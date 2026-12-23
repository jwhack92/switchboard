// Finding a setting on the Settings page: the filter in its header, the list of groups
// beside the form (a row above it in a narrow window), and the keys of the two.
//
// The form is written anew each time it opens (settings-panel.js), and attach() is told
// then. The header, the list and the listeners are there once. Nothing runs while the
// page is closed: scrolling and typing are all that starts something.
//
//   SettingsFind.attach({ project, leave, isEdited, setOpen })  a new form is on the page. leave(): Escape was
//                                            pressed; setOpen(group, isOpen): "More" of a group was
//   SettingsFind.search(query)               as typed into the filter
//   SettingsFind.clear()                     every setting is shown again
//   SettingsFind.show(id)                    opens the global settings at this control
//   SettingsFind.reveal(id)                  the same in the form that is on the page
//   SettingsFind.press()                     the gear: opens the global settings, and closes them again
//
// The first functions are pure. The rest reads these when it is called:
//   settings-list.js: SettingsList; settings-panel.js: openSettingsViewer, returnToSettings
//   dialog-keys.js: KEY_LAYERS; quick-switcher.js: ignoreHeldKey
//   grid-view.js: isTextEditingTarget; app.js: isMac

/**
 * The group the reader is at. tops: where each begins in the form, from top to bottom.
 * The line that decides is at the top of the page, and moves to its bottom over the last
 * screen: a short group at the end never gets to the top.
 */
function settingsGroupAt(tops, { top, height, full }) {
  const end = Math.max(0, full - height);
  const from = Math.max(0, end - height);
  const line = top + 24 + (end > from ? height * Math.max(0, top - from) / (end - from) : 0);
  return Math.max(0, tops.findLastIndex((at) => at <= line));
}

/** 'filter' for Ctrl+F and "/", 'escape' for Escape, else null. typing: the key goes into a field. */
function settingsKey(e, { mac, typing }) {
  if (e.isComposing) return null;
  if (e.key === 'Escape') return 'escape';
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (e.key.toLowerCase() === 'f' && mod && !e.shiftKey && !e.altKey) return 'filter';
  // Where "/" stands on Shift+7 the Shift is held.
  return e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey ? 'filter' : null;
}

(function () {
  if (typeof document === 'undefined') return;

  const viewer = document.getElementById('settings-viewer');
  const body = document.getElementById('settings-viewer-body');
  const nav = document.getElementById('settings-groups');
  const input = document.getElementById('settings-filter');
  const found = document.getElementById('settings-found');

  let form = null;     // what attach() was told, with its groups
  let chosen = null;   // { group, top }: gone to with the list, until the page is scrolled on
  let typed = '';      // what the form is filtered by
  let before = 0;      // where the page stood when the filter was empty
  let drawing = false;

  const control = (row) => row.querySelector('.settings-field-control :is(input, select, button):not(:disabled)')
    || row.querySelector('input:not(:disabled)'); // a project that uses the global value

  function attach({ project = false, leave, isEdited = () => false, setOpen = () => {} }) {
    const groups = [...body.querySelectorAll('.settings-section')].filter((el) => el.style.display !== 'none').map((el) => {
      const title = el.querySelector('.settings-section-title');
      title.tabIndex = -1;
      title.setAttribute('role', 'heading');
      title.setAttribute('aria-level', '3');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-group-btn';
      button.textContent = title.textContent;
      const more = el.querySelector('.settings-more-btn');
      const group = { el, title, button, more, rare: more?.nextElementSibling, rows: [...el.querySelectorAll('.settings-field')] };
      button.addEventListener('click', () => goTo(group));
      more?.addEventListener('click', () => { open(group, group.rare.hidden); showPlace(); });
      group.setOpen = (isOpen) => setOpen(el.dataset.group, isOpen);
      return group;
    });
    const nothing = document.createElement('p');
    nothing.className = 'settings-nothing';
    nothing.hidden = true;
    body.querySelector('.settings-form').append(nothing);
    nav.replaceChildren(...groups.map((group) => group.button));
    form = { project, leave, isEdited, groups, nothing };
    chosen = null;
    input.value = typed = '';
    // Looked at once: a line that came with the first change would push the field away from the hand.
    document.getElementById('settings-about')?.classList.toggle('nothing-changed', !groups.some(({ title, rows }) => rows.some((row) => SettingsList.settingMatches(textOf(row, title.textContent), 'changed')))
      && !window.KeysSettings?.has((text) => SettingsList.settingMatches(text, 'changed')));
    filter();
  }

  // --- The groups ---

  function open(group, isOpen) {
    if (!group.more) return;
    group.rare.hidden = !isOpen;
    group.more.setAttribute('aria-expanded', String(isOpen));
    group.setOpen(isOpen);
  }

  const topOf = (el) => el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;

  function goTo(group) {
    body.scrollTop = topOf(group.el) - 12;
    chosen = { group, top: body.scrollTop };
    showPlace();
    group.title.focus({ preventScroll: true });
  }

  /** Marks the group the page is at. */
  function showPlace() {
    if (!form) return;
    if (chosen && Math.abs(body.scrollTop - chosen.top) > 1) chosen = null;
    const shown = form.groups.filter((group) => !group.el.hidden);
    const at = chosen?.group
      || shown[settingsGroupAt(shown.map((group) => topOf(group.el)), { top: body.scrollTop, height: body.clientHeight, full: body.scrollHeight })];
    for (const { button } of form.groups) {
      if (button === at?.button) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    if (!at || nav.scrollWidth <= nav.clientWidth) return;
    // The row above a narrow page moves sideways to the button.
    const { left, right } = at.button.getBoundingClientRect();
    const row = nav.getBoundingClientRect();
    if (left < row.left) nav.scrollLeft += left - row.left - 12;
    else if (right > row.right) nav.scrollLeft += right - row.right + 12;
  }

  body.addEventListener('scroll', () => {
    if (drawing) return;
    drawing = true;
    requestAnimationFrame(() => { drawing = false; showPlace(); });
  }, { passive: true });

  // --- The filter ---

  /** Everything a row can be found by: what it says, its other names, and those it had before. "changed" finds what differs from its default. */
  function textOf(row, title) {
    const parts = [...row.querySelectorAll('.settings-label, .settings-description, .settings-mark-text, option')].map((el) => el.textContent);
    const known = SettingsList.SETTINGS.find(({ id }) => row.querySelector('#' + id));
    return [title, ...parts, known && SettingsList.wordsFor(known), row.classList.contains('is-marked') ? 'changed' : ''].join('\n');
  }

  /** No setting, but a thing that was called so in an older version (moved-things.js), or ''. */
  function elsewhereNow(query) {
    const [moved] = window.MovedThings?.find(query, 1) || [];
    return moved ? `No setting. “${moved.name}” was ${moved.entry.place}. Now: ${moved.entry.now}.` : '';
  }

  function filter() {
    const query = input.value.trim();
    let count = 0;
    let byKey = false; // only what is in the table of keys is found
    for (const { el, title, button, rows, more, rare } of form.groups) {
      let any = false;
      // Whoever looks for one finds it at once, wherever it is.
      if (more) {
        more.hidden = !!query;
        rare.hidden = !query && more.getAttribute('aria-expanded') !== 'true';
      }
      for (const row of rows) {
        row.hidden = !SettingsList.settingMatches(textOf(row, title.textContent), query);
        if (row.hidden && row.querySelector('#sv-keys') && window.KeysSettings?.has((text) => SettingsList.settingMatches(text, query))) {
          row.hidden = false;
          byKey = true;
        }
        if (row.hidden) continue;
        any = true;
        count++;
      }
      el.hidden = button.hidden = !any;
    }
    window.KeysSettings?.search(byKey ? query : '');
    found.textContent = query ? `${count} found` : '';
    form.nothing.hidden = count > 0;
    if (!count) {
      const elsewhere = form.project ? SettingsList.SETTINGS
        .filter((one) => one.only === 'global' && SettingsList.settingMatches(`${one.place} ${one.label} ${SettingsList.wordsFor(one)}`, query)).map((one) => one.label) : [];
      form.nothing.textContent = elsewhere.length ? `Not in the settings of a folder. In Global settings: ${elsewhere.join(', ')}.` : !form.project && query.toLowerCase() === 'changed' ? 'Nothing is changed: every setting has its default.'
        : elsewhereNow(query) || 'Nothing matches. Try another word, or look through the groups.';
    }
    const about = document.getElementById('settings-about');
    if (about) about.hidden = !!query;
    chosen = null;
    showPlace();
  }

  function search(query) {
    input.value = query;
    input.dispatchEvent(new Event('input'));
    input.focus();
  }

  function clear() {
    if (!input.value) return;
    const row = body.contains(document.activeElement) && document.activeElement.closest('.ks-row, .settings-field');
    input.value = typed = '';
    // Found behind "More", and in use: that stays open.
    const group = row && form.groups.find(({ rare }) => rare?.contains(row));
    if (group) open(group, true);
    filter();
    // Found and in use: it stays in view.
    if (row) row.scrollIntoView({ block: 'center' }); else body.scrollTop = before;
  }

  input.addEventListener('input', () => {
    if (!form) return;
    if (!typed) before = body.scrollTop;
    typed = input.value.trim();
    filter();
    body.scrollTop = typed ? 0 : before;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !input.value.trim()) return;
    e.preventDefault();
    const first = form?.groups.flatMap((group) => group.rows).find((row) => !row.hidden && control(row));
    if (first) control(first).focus();
  });

  // --- The keys ---

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e._handled || !form || viewer.style.display === 'none') return;
    if (document.querySelector(`${KEY_LAYERS}, dialog[open]`)) return;
    const key = settingsKey(e, { mac: isMac, typing: isTextEditingTarget(e.target) && !['checkbox', 'range'].includes(e.target.type) });
    if (!key) return;
    const here = viewer.contains(e.target) || e.target === document.body;
    if (key === 'filter') {
      if (!here && e.key === '/') return;
      e.preventDefault();
      input.focus();
      input.select();
      return;
    }
    // Escape in the sidebar ends something there.
    if (!here) return;
    e.preventDefault();
    if (input.value) { clear(); return; }
    if (e.repeat) return; // the one that emptied the filter is still down
    ignoreHeldKey();
    form.leave();
  });

  /** Opens the global settings at a control. What was typed there and not saved stays. */
  async function show(id) {
    if (!returnToSettings('global')) await openSettingsViewer('global');
    reveal(id);
  }

  /** The form that is on the page, at a control: behind "More" too, and over a filter that hides it. */
  function reveal(id) {
    const el = document.getElementById(id);
    if (!el || !form) return;
    clear();
    const row = el.closest('.settings-field');
    const group = form.groups.find(({ rare }) => rare?.contains(row));
    if (group) open(group, true);
    row.scrollIntoView({ block: 'center' });
    row.classList.add('help-shown'); // help-view.css
    row.addEventListener('animationend', () => row.classList.remove('help-shown'), { once: true });
    // A list that is filled later has no focus of its own: its first button.
    (el.matches('input, select, button, textarea') ? el : control(row) || el).focus({ preventScroll: true });
  }

  /** As Escape does. What could not be saved and was left for a look at something else is there again. */
  async function press() {
    const wasGlobal = !form?.project;
    if (form && viewer.style.display !== 'none') {
      await form.leave();
      if (wasGlobal || viewer.style.display !== 'none') return;
    }
    if (!(form?.isEdited() && returnToSettings('global'))) await openSettingsViewer('global');
  }

  window.SettingsFind = { attach, search, clear, show, reveal, press };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { settingsGroupAt, settingsKey };
