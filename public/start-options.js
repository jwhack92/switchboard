// start-options.js: what a session was started with, for when it is started again
// from its row. Loaded by the page and by main (session-start-options.js).
//
// Kept is what was chosen for the session: each option of the dialog that is not what
// the settings gave at that moment. The rest follows the settings as they are at the next
// start, as it always did (relaunch-options.js has the same rule). A worktree is
// not kept: it is made once.
//
// Depends, in the page, on SessionConfig (session-config.js), which loads before it.
(function (root) {
  const config = typeof window !== 'undefined' ? window.SessionConfig : require('./session-config');
  const PERMISSION = ['permissionMode', 'dangerouslySkipPermissions'];
  const NOT_KEPT = ['worktree', 'worktreeName', 'mcpEmulation'];
  const FIELDS = config.fieldsFor('claude').filter((field) => !NOT_KEPT.includes(field.key));

  /** Only what the dialog knows, and only values it would take. */
  function clean(options) {
    const out = {};
    for (const { key } of FIELDS) {
      if (options?.[key] === undefined) continue;
      try { Object.assign(out, config.normalizeOverrides('claude', { [key]: options[key] })); } catch { /* from an older version, or not text */ }
    }
    return out;
  }

  /** What differs from the settings, or null when nothing does. settings: what resolveDefaultSessionOptions gives (dialogs.js). */
  function chosenOf(options, settings = {}) {
    const [mine, given] = [clean(options), clean(settings)];
    // Beside the skip a mode says nothing, and only the dialog leaves it there. As a difference it would
    // keep the skip with the session, also once the settings ask again.
    for (const one of [mine, given]) if (one.dangerouslySkipPermissions) delete one.permissionMode;
    const differs = (key) => (mine[key] || '') !== (given[key] || '');
    const out = {};
    // The two say one thing together.
    if (PERMISSION.some(differs)) Object.assign(out, { permissionMode: mine.permissionMode || null, dangerouslySkipPermissions: !!mine.dangerouslySkipPermissions });
    for (const { key, type } of FIELDS) {
      if (!PERMISSION.includes(key) && differs(key)) out[key] = mine[key] ?? (type === 'boolean' ? false : '');
    }
    return Object.keys(out).length ? out : null;
  }

  /** The options for the next start: the settings of now, and over them what was chosen. */
  const apply = (settings, chosen) => ({ ...settings, ...clean(chosen) });

  /** From the database: text, null, or something damaged. */
  function read(text) {
    if (!text) return null;
    try {
      const chosen = clean(JSON.parse(text));
      return Object.keys(chosen).length ? chosen : null;
    } catch { return null; }
  }

  const listOf = (text) => text.split(',').map((one) => one.trim()).filter(Boolean);

  /** For the menu: { short, long }, or null. short is one line, long a line for each option with its whole value. */
  function describe(chosen) {
    if (!chosen) return null;
    const parts = [];
    const lines = [];
    const add = (part, line = part) => { parts.push(part); lines.push(line); };
    if (chosen.dangerouslySkipPermissions) add('no permission questions', 'Permission mode: Dangerous Skip');
    else if ('permissionMode' in chosen) {
      const label = config.PERMISSION_MODES.find((mode) => mode.value === chosen.permissionMode)?.label || 'Default';
      add(chosen.permissionMode ? label : 'default permissions', `Permission mode: ${label}`);
    }
    for (const { key, label, choices, type } of FIELDS) {
      const value = chosen[key];
      if (value === undefined || PERMISSION.includes(key)) continue;
      if (type === 'boolean') add(value ? label : `no ${label}`, `${label}: ${value ? 'on' : 'off'}`);
      else if (!value) add(`no ${label.toLowerCase()}`, `${label}: none`);
      else if (key === 'addDirs') { const n = listOf(value).length; add(`${n} more ${n === 1 ? 'folder' : 'folders'}`, `${label}: ${listOf(value).join(', ')}`); }
      else if (key === 'model') add(value, `Model: ${value}`);
      else if (choices) { const name = choices.find((choice) => choice.value === value).label; add(`${name} effort`, `${label}: ${name}`); }
      else add(label.toLowerCase(), `${label}: ${value}`);
    }
    return { short: parts.join(', '), long: lines.join('\n') };
  }

  // --- Only in the page ---

  /** In the background: the start does not wait for it. settings: a promise is fine. */
  async function keep(sessionId, options, settings) {
    try { await root.api?.keepStartOptions(sessionId, chosenOf(options, await settings)); } catch (err) { console.warn('[start-options] not kept', err); }
  }

  /** What was chosen for a session, asked at its start: the lists may not be there yet. */
  async function of(sessionId) {
    try { return await root.api?.getStartOptions(sessionId); } catch { return null; }
  }

  const api = { clean, chosenOf, apply, read, describe, keep, of };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StartOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
