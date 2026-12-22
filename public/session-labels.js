// session-labels.js: the labels of a session, a few short words the user gives
// it. "Labels…" in the menu of a session changes them; the card beside a row and
// the message history show them; "label:x" in the search box finds them, and the
// View menu puts that there.
//
// The first part has no page: main cleans, keeps and searches with it
// (session-labels-ipc.js, conversation-search.js).
//
// Reads when called: cachedAllProjects, sessionMap, searchInput, runSearch,
// jsonlViewerTitle (app.js), cleanDisplayName (utils.js), holdDialogKeys
// (dialog-keys.js), alertDialog (dialogs.js).

(function () {
  'use strict';

  const LABELS_MOST = 5;
  const LABEL_LENGTH = 24;

  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  /** What a label can hold: one line, without what parts labels or ends one in a search. */
  const cleanLabel = (text) => (Array.from(String(text ?? '').replace(/[\p{Cc}\p{Cf}\s",]+/gu, ' ').trim()).slice(0, LABEL_LENGTH).join('').trim());

  /** A list or a text with commas as a clean list: none twice, not too many. */
  function cleanLabels(value) {
    const list = [];
    for (const one of Array.isArray(value) ? value : String(value ?? '').split(',')) {
      const label = cleanLabel(one);
      if (label && !list.some((other) => same(other, label))) list.push(label);
    }
    return list.slice(0, LABELS_MOST);
  }

  /**
   * What a box saves that was opened with `before`, when another window has made it `now`
   * meanwhile: the list of the box, with what came there and without what went there.
   */
  function mergeLabels(before, now, chosen) {
    const has = (list, label) => list.some((one) => same(one, label));
    const [old, there, mine] = [before, now, chosen].map(cleanLabels);
    const kept = mine.filter((label) => has(there, label) || !has(old, label));
    return cleanLabels([...kept, ...there.filter((label) => !has(old, label))]);
  }

  /** What the database holds as a list. */
  function readLabels(stored) {
    if (!stored) return [];
    try { const list = JSON.parse(stored); return Array.isArray(list) ? cleanLabels(list) : []; } catch { return []; }
  }

  // --- "label:x" ---

  const TERM = /(^|\s)label:(?:"([^"]*)"?|(\S*))/giu;

  /** A search in its parts: { labels, rest }. A label with a space stands in quotes. */
  function labelQuery(query) {
    const labels = [];
    const rest = String(query ?? '').replace(TERM, (_all, _before, quoted, plain) => { labels.push(cleanLabel(quoted ?? plain)); return ' '; });
    return { labels, rest: rest.replace(/\s+/g, ' ').trim() };
  }

  /**
   * Which sessions have all of these labels. of: Map of session id -> its labels. The beginning
   * of a label is enough, as long as no label is called just that. '' ("label:"): any label.
   */
  function sessionsWithLabels(wanted, of) {
    const isWhole = wanted.map((label) => [...of.values()].some((list) => list.some((one) => same(one, label))));
    const has = (list, label, i) => list.some((one) => (isWhole[i] ? same(one, label) : one.toLowerCase().startsWith(label.toLowerCase())));
    return new Set([...of].filter(([, list]) => wanted.every((label, i) => has(list, label, i))).map(([id]) => id));
  }

  const termOf = (label) => (/\s/.test(label) ? `label:"${label}"` : `label:${label}`);

  /** The search with this label added, or taken out when it is in it. */
  function toggleInQuery(query, label) {
    let was = false;
    const without = String(query ?? '').replace(TERM, (all, before, quoted, plain) => {
      if (!same(cleanLabel(quoted ?? plain), label)) return all;
      was = true;
      return before;
    }).replace(/\s+/g, ' ').trim();
    return was ? without : [without, termOf(label)].filter(Boolean).join(' ');
  }

  /** Every label in use, the one on most sessions first. */
  function labelsInUse(sessions) {
    const count = new Map(); // small letters -> { label, n }
    for (const { labels } of sessions) {
      for (const label of labels || []) {
        const key = label.toLowerCase();
        if (count.has(key)) count.get(key).n++; else count.set(key, { label, n: 1 });
      }
    }
    return [...count.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map(({ label }) => label);
  }

  const api = { LABELS_MOST, LABEL_LENGTH, cleanLabels, mergeLabels, readLabels, labelQuery, sessionsWithLabels, toggleInQuery, labelsInUse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  const known = () => labelsInUse(cachedAllProjects.flatMap((project) => project.sessions));

  function make(tag, className, parent, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text !== undefined) el.textContent = text;
    parent?.append(el);
    return el;
  }

  /** The box behind "Labels…". It looks like that of "Set aside…" (set-aside.css). */
  function open(session) {
    const id = session.sessionId;
    const before = (sessionMap.get(id) || session).labels || [];
    const overlay = make('div', 'modal-overlay sa-overlay');
    const box = make('div', 'sa-box', overlay);
    make('h3', 'sa-title', box, 'Labels');
    make('div', 'sa-name', box, cleanDisplayName(session.name || session.aiTitle || session.summary) || 'New session');

    const label = make('label', 'label-field', box, 'Labels, with commas between them');
    const input = make('input', 'sa-time', label);
    input.type = 'text';
    input.spellcheck = false;
    input.value = before.join(', ');
    const help = make('p', 'sa-text', box, `Up to ${LABELS_MOST}, each up to ${LABEL_LENGTH} characters. Find them with label: in the search box.`);
    help.id = 'session-labels-help';
    input.setAttribute('aria-describedby', help.id);

    const used = known().slice(0, 12);
    const choices = make('div', 'label-choices', box);
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'Labels in use');
    const buttons = used.map((one) => {
      const button = make('button', 'sa-btn', choices, one);
      button.addEventListener('click', () => {
        const now = cleanLabels(input.value);
        const has = now.some((other) => same(other, one));
        if (!has && now.length >= LABELS_MOST) { wrong.textContent = `A session has at most ${LABELS_MOST} labels.`; return; }
        input.value = (has ? now.filter((other) => !same(other, one)) : [...now, one]).join(', ');
        paint();
      });
      return button;
    });

    const wrong = make('div', 'sa-wrong', box);
    wrong.setAttribute('role', 'alert');
    const foot = make('div', 'sa-foot label-foot', box);
    make('button', 'sa-btn', foot, 'Cancel').addEventListener('click', () => close());
    make('button', 'sa-btn sa-btn--main', foot, 'Save').addEventListener('click', save);

    function paint() {
      const now = cleanLabels(input.value);
      wrong.textContent = '';
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(now.some((other) => same(other, used[i])))));
    }
    input.addEventListener('input', paint);
    paint();

    async function save() {
      const typed = input.value.split(',').map((one) => one.trim()).filter(Boolean);
      if (typed.length > LABELS_MOST) { wrong.textContent = `A session has at most ${LABELS_MOST} labels.`; input.focus(); return; }
      if (typed.some((one) => Array.from(one).length > LABEL_LENGTH)) { wrong.textContent = `A label has at most ${LABEL_LENGTH} characters.`; input.focus(); return; }
      close();
      const { ok, error } = await window.api.setSessionLabels(id, cleanLabels(input.value), before).catch((err) => ({ ok: false, error: err.message }));
      if (!ok) { await alertDialog(`The labels were not saved. ${error}`); return; }
      if (labelQuery(searchInput.value).labels.length) runSearch();
    }

    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      keys.release();
    }
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) e.preventDefault(); }); // it holds typed work: not closed by a stray click
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation(); // nothing pressed here is a shortcut of the page
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && e.target === input && !e.isComposing) { e.preventDefault(); if (!e.repeat) save(); }
      else if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target !== input) e.preventDefault(); // held since the menu
    });
    document.body.append(overlay);
    const start = () => { input.focus(); input.select(); };
    const keys = holdDialogKeys(overlay, { start });
    start();
  }

  /** For the View menu: { names, on }, or null while no session has a label. */
  function filter() {
    const names = known().slice(0, 30);
    const inBox = labelQuery(searchInput.value).labels;
    return names.length ? { names, on: names.filter((name) => inBox.some((one) => same(one, name))) } : null;
  }

  function toggleFilter(label) {
    searchInput.value = toggleInQuery(searchInput.value, label);
    searchInput.dispatchEvent(new Event('input'));
  }

  /** In the header of the message history. */
  function showInHistory(session) {
    let button = document.getElementById('jsonl-viewer-labels');
    if (!button) {
      button = make('button', '');
      button.id = 'jsonl-viewer-labels';
      document.getElementById('jsonl-viewer-session-id').after(button);
      button.addEventListener('click', () => { const now = sessionMap.get(button.dataset.sessionId); if (now) open(now); });
    }
    const labels = (sessionMap.get(session.sessionId) || session).labels || [];
    button.dataset.sessionId = session.sessionId;
    button.hidden = !labels.length;
    button.textContent = labels.join(' · ');
    button.title = `Labels: ${labels.join(', ')}. Click to change them`;
    button.setAttribute('aria-label', button.title);
  }

  /** After a render: the list says what is true now. */
  function refresh() {
    const id = document.getElementById('jsonl-viewer-labels')?.dataset.sessionId;
    if (id && sessionMap.has(id)) showInHistory(sessionMap.get(id));
  }

  window.SessionLabels = { ...api, open, filter, toggleFilter, showInHistory, refresh };
})();
