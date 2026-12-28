// --- Utility functions (shared across renderer modules) ---

/**
 * Shorten a project path for display: its last two segments, or "Scratch"
 * (scratch-session.js).
 *
 * Splits on both separators. projectPath comes from a session's `cwd`, which on
 * Windows is backslash-separated — splitting on '/' alone finds no separator, so
 * every "short" label rendered the entire path.
 */
function shortProjectPath(projectPath) {
  if (!projectPath) return '';
  if (typeof isScratchFolder === 'function' && isScratchFolder(projectPath)) return SCRATCH_LABEL;
  return projectPath.split(/[\\/]/).filter(Boolean).slice(-2).join('/');
}

/**
 * Permission modes offered for a session, in the order they're shown.
 *
 * `value` is passed verbatim to `claude --permission-mode`, so each one must
 * stay a member of that flag's choice list (as of CLI 2.1.220: acceptEdits,
 * auto, bypassPermissions, manual, dontAsk, plan). A `null` value means we omit
 * the flag entirely and let the CLI apply the user's own configured default.
 *
 * Shared by both session dialogs and the settings panel — the list used to be
 * copy-pasted in all three, so a new mode reached only whichever copy someone
 * remembered to edit.
 */
const PERMISSION_MODES = [
  { value: null, label: 'Default', desc: 'Asks before every action' },
  { value: 'auto', label: 'Auto', desc: 'Does routine work, stops before risky actions' },
  { value: 'acceptEdits', label: 'Accept edits', desc: 'Changes files without asking, asks for the rest' },
  { value: 'plan', label: 'Plan mode', desc: 'Reads and plans, changes nothing' },
  { value: 'dontAsk', label: "Don't ask", desc: 'Refuses what is not allowed, never asks' },
  { value: 'bypassPermissions', label: 'Bypass', desc: 'Does everything without asking' },
];

// Mirror Claude CLI's project-folder naming. Must stay in sync with
// encode-project-path.js (main process). Reverse-engineered from claude CLI 2.1.126.
function encodeProjectPath(projectPath) {
  const sanitized = projectPath.replace(/[^a-zA-Z0-9]/g, '-');
  if (sanitized.length <= 200) return sanitized;
  let h = 0;
  for (let i = 0; i < projectPath.length; i++) {
    h = (h << 5) - h + projectPath.charCodeAt(i) | 0;
  }
  return sanitized.slice(0, 200) + '-' + Math.abs(h).toString(36);
}

function cleanDisplayName(name) {
  if (!name) return name;
  // Begun with a command that only sets something: nothing was asked yet, and "/login login" says nothing.
  if (/^\s*(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/(?:login|logout|clear|effort|model|mcp|config|status|usage|cost|context|help|ide|fast|permissions|hooks|agents|plugin|doctor|memory|color|theme|vim|terminal-setup|autocompact|output-style|reload-plugins|reload-skills|remote-control|rename|resume|exit|privacy-settings|statusline|release-notes|upgrade)<\/command-name>/.test(name)) return 'New session';
  const prefix = 'Implement the following plan:';
  if (name.startsWith(prefix)) name = name.slice(prefix.length).trim();
  // Strip XML/HTML-like tags (e.g. <command>, </message>, <system-reminder>)
  name = name.replace(/<\/?[a-zA-Z][a-zA-Z0-9_-]*(?:\s[^>]*)?\/?>/g, ' ');
  // What turns the direction of writing would turn the words around the name too
  name = name.replace(/[\u202A-\u202E\u2066-\u2069]/g, '');
  // Collapse multiple spaces and trim
  name = name.replace(/\s+/g, ' ').trim();
  return name;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(date) {
  const now = new Date();
  const diff = now - date;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  if (Number.isNaN(diff)) return 'Invalid Date';
  // Not toLocaleDateString: it sets up the format anew each time, and the list asks for a thousand dates per render.
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** A new element. The text is only ever text, and a button never sends a form. */
function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  if (className) el.className = className;
  if (text || text === 0) el.textContent = text;
  return el;
}

/** The same, at the end of `parent` when there is one. */
function makeIn(tag, className, parent, text) {
  const el = makeEl(tag, className, text);
  parent?.append(el);
  return el;
}

/** The same with `props`: what is no property of the element becomes an attribute. A child that is null is left out. */
function makeWith(tag, className, props = {}, ...children) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [key, value] of Object.entries(props)) {
    if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((child) => child != null));
  return el;
}

/** The row at `index` is the chosen one of a list, for the eye and for a screen reader, and in view. */
function markChosen(rows, index, scroll = true) {
  [...rows].forEach((row, i) => {
    row.classList.toggle('selected', i === index);
    row.setAttribute('aria-selected', String(i === index));
    if (i === index && scroll) row.scrollIntoView({ block: 'nearest' });
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  // innerHTML leaves quotes alone, and this also goes into value="..." and
  // title="...", where the first quote would end the value.
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
