// history-text.js: what the message history says about its texts and gives to
// the clipboard. No DOM of its own, so main uses it too (history-export.js).
//
// A transcript holds text from anywhere. Nothing here makes HTML, and no search
// goes over a text more than once, however it is written.

const HISTORY_FOLD_LINES = 6;    // what a folded result still shows
const HISTORY_FOLD_FROM = 12;    // folding away less than this is not worth a click
const HISTORY_FOLD_CHARS = 1500; // a few very long lines are long too

// --- Code ---

const HISTORY_SHELL = /^(?:|sh|bash|zsh|fish|shell|console|terminal|shell-?session|cmd|bat|powershell|pwsh|ps1|text|txt)$/i;
const HISTORY_PROMPT = /^(?:\([\w.-]{1,60}\) )?(?:(?:[\w.-]{1,60}@[\w.-]{1,60}(?::| )[^$#\n]{0,200})?\$ |PS [A-Za-z]:[^>\n]{0,200}> |[A-Za-z]:\\[^>\n]{0,200}> ?)/;

/** Lines numbered one after the other: the text without the numbers, or null. */
function historyWithoutNumbers(text, tab) {
  const lines = text.split('\n');
  const mark = tab ? /^ *(\d{1,7})(?:\u2192|\t)/ : /^ *(\d{1,7})(?:\u2192| ?[|\u2502](?: |$))/;
  let before = null, at = 0;
  for (; at < lines.length; at++) {
    const found = mark.exec(lines[at]);
    if (!found || (before !== null && Number(found[1]) !== before + 1)) break;
    before = Number(found[1]);
    lines[at] = lines[at].slice(found[0].length);
  }
  if (!at) return null;
  if (!tab) return at === lines.length && (at > 1 || text.includes('\u2192')) ? lines.join('\n') : null;
  // Claude Code writes a reminder for the model below a file it has read.
  const rest = historyWithoutTags(lines.slice(at).join('\n'), ['system-reminder']);
  return lines.slice(0, at).join('\n') + (rest.trim() ? '\n' + rest : '');
}

/**
 * A code block as it is wanted on the clipboard: without line numbers, and
 * without the prompt in front of a command. lang: what the block says it is.
 * read: it is what the tool Read answered, which numbers with a tab too.
 */
function historyCodeText(text, { lang = '', read = false } = {}) {
  const code = text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  const plain = historyWithoutNumbers(code, read);
  if (plain !== null) return plain;
  if (read || !HISTORY_SHELL.test(lang)) return code;
  const lines = code.split('\n');
  const first = lines.find((line) => line.trim());
  if (!first || !HISTORY_PROMPT.test(first)) return code;
  return lines.map((line) => line.replace(HISTORY_PROMPT, '')).join('\n');
}

// --- Long results ---

// Made once: toLocaleString() makes one at every call.
// Made for the first number that is written: main loads this file before its first window.
let historyNumberFormat = null;
const historyNumber = (value) => (historyNumberFormat ||= new Intl.NumberFormat('en-US')).format(value);

function historySize(text) {
  let lines = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lines++;
  if (text.endsWith('\n')) lines--;
  const size = text.length < 1000 ? `${text.length} character${text.length === 1 ? '' : 's'}`
    : text.length < 1e6 ? `${Math.round(text.length / 1000)} KB` : `${(text.length / 1e6).toFixed(1)} MB`;
  return { lines, label: `${historyNumber(lines)} ${lines === 1 ? 'line' : 'lines'}, ${size}` };
}

const historyIsLong = (size, text) => size.lines >= HISTORY_FOLD_FROM || text.length > HISTORY_FOLD_CHARS;

// --- What the user wrote ---

/** Without <name>…</name> of these names, and without one that never ends. */
function historyWithoutTags(text, names) {
  for (const name of names) {
    const open = `<${name}>`, close = `</${name}>`;
    let from = text.indexOf(open);
    if (from === -1) continue;
    let out = '', at = 0;
    while (from !== -1) {
      out += text.slice(at, from);
      const end = text.indexOf(close, from);
      if (end === -1) { at = text.length; break; }
      at = end + close.length;
      from = text.indexOf(open, at);
    }
    text = out + text.slice(at);
  }
  return text;
}

function historyTagText(text, name) {
  const from = text.indexOf(`<${name}>`);
  const end = from === -1 ? -1 : text.indexOf(`</${name}>`, from);
  return end === -1 ? '' : text.slice(from + name.length + 2, end).trim();
}

const HISTORY_ADDED = ['system-reminder', 'ide_opened_file', 'ide_selection', 'local-command-caveat'];
// A user entry that starts with one of these comes from a program.
const HISTORY_NOT_TYPED = /^(?:<(?:local-command-|bash-|task-notification|teammate-message|user-prompt-submit-hook)|\[Request interrupted)/;

const historyBlocks = (entry) => {
  const content = entry.message?.content || entry.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter((block) => block && typeof block === 'object') : [];
};
const historyRole = (entry) => {
  const role = entry.type === 'message' ? entry.role : entry.type;
  return role === 'user' || role === 'assistant' ? role : null;
};

/** The Markdown of a message, without its tool calls and its thinking. */
function historyMarkdownOf(entry) {
  return historyBlocks(entry).filter((b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim())
    .map((b) => b.text.trim()).join('\n\n');
}

/** What the user typed in this entry, or '' when it is not theirs: a result, a note for the model, a summary. */
function historyTyped(entry) {
  if (entry._localCmd) return `! ${entry._localCmd.cmd}`;
  if (historyRole(entry) !== 'user' || entry.isMeta || entry.isCompactSummary || entry.isVisibleInTranscriptOnly) return '';
  const text = historyWithoutTags(historyMarkdownOf(entry), HISTORY_ADDED).trim();
  const typed = historyTagText(text, 'bash-input');
  if (typed) return `! ${typed}`;
  if (/^<command-(?:name|message)>/.test(text)) return `${historyTagText(text, 'command-name')} ${historyTagText(text, 'command-args')}`.trim();
  if (HISTORY_NOT_TYPED.test(text)) return '';
  if (!text) return historyBlocks(entry).some((b) => b.type === 'image') ? '[Image]' : '';
  return text;
}

// --- Time ---

function historyLasted(ms) {
  if (ms < 1000) return 'less than a second';
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
  const minutes = Math.floor(ms / 60000), seconds = Math.floor((ms % 60000) / 1000);
  if (minutes < 60) return `${minutes} min ${seconds} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const historyCount = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/** 'Took 12 s · 1,234 tokens out, 56,789 in (50,000 cached)', as far as it is known. */
function historyStepText({ from, to, usage }) {
  const parts = [];
  if (Number.isFinite(from) && Number.isFinite(to) && to >= from) parts.push(`Took ${historyLasted(to - from)}`);
  if (usage && typeof usage === 'object') {
    const number = (value) => historyNumber(value);
    const cached = historyCount(usage.cache_read_input_tokens);
    const read = historyCount(usage.input_tokens) + historyCount(usage.cache_creation_input_tokens) + cached;
    const written = historyCount(usage.output_tokens);
    if (read || written) parts.push(`${number(written)} tokens out, ${number(read)} in${cached ? ` (${number(cached)} cached)` : ''}`);
  }
  return parts.join(' \u00b7 ');
}

/** The local day of an instant, to compare with another one's. */
function historyDay(ms) {
  const d = new Date(ms);
  return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
}

// --- A selection ---

const HISTORY_NOT_COPIED = new Set(['jsonl-ts', 'jsonl-copy', 'jsonl-run', 'jsonl-fold-btn', 'jsonl-toggle', 'jsonl-tool-bullet', 'jsonl-agent-links', 'jsonl-meta-icon',
  'code-block-head', 'md-diagram-bar']);
const HISTORY_APART = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'TABLE', 'BLOCKQUOTE', 'HR']);

/**
 * The text of a message as it reads on the screen, without times and buttons.
 * clip(textNode) gives the selected part of a text; has(node): any of it is selected.
 */
function historyPlainText(root, clip = (node) => node.data, has = () => true) {
  let out = '';
  /** At least n line ends before what follows. */
  const gap = (n) => {
    if (!out) return;
    let there = 0;
    while (there < n && out[out.length - 1 - there] === '\n') there++;
    out += '\n'.repeat(n - there);
  };
  const visit = (node, depth, pre) => {
    if (!has(node)) return;
    if (node.nodeType === 3) {
      const text = clip(node);
      if (pre) out += text;
      else if (text.trim() || !text.includes('\n')) out += text.replace(/[ \t\r\n]+/g, ' ');
      return;
    }
    // The className of an icon (svg) is not a text.
    if (node.nodeType !== 1 || node.style?.display === 'none' || typeof node.className !== 'string') return;
    const names = node.className.split(' ');
    if (names.some((name) => HISTORY_NOT_COPIED.has(name))) return;
    const tag = node.tagName;
    if (tag === 'BR') { out += '\n'; return; }
    const isList = tag === 'UL' || tag === 'OL';
    const apart = HISTORY_APART.has(tag) || (isList && depth === 0);
    // A paragraph in a list or a table does not get lines of its own.
    const inside = node.parentNode && /^(?:LI|TD|TH)$/.test(node.parentNode.tagName);
    if (apart && !inside) gap(2);
    else if (tag === 'DIV' || tag === 'LI' || tag === 'TR' || isList) gap(1);
    if (tag === 'LI') {
      const list = node.parentNode;
      const number = list.tagName === 'OL' && [...list.children].indexOf(node) + (Number(list.start) || 1);
      out += '  '.repeat(Math.max(0, depth - 1)) + (number ? `${number}. ` : '- ');
    }
    if ((tag === 'TD' || tag === 'TH') && node.previousElementSibling) out += '\t';
    const from = out.length;
    for (const child of node.childNodes) visit(child, depth + (isList ? 1 : 0), pre || tag === 'PRE');
    // Of a folded result only what it shows.
    if (tag === 'PRE' && /\bjsonl-folded\b/.test(node.parentNode?.className || '')) {
      const lines = out.slice(from).split('\n');
      if (lines.length > HISTORY_FOLD_LINES) {
        out = out.slice(0, from) + lines.slice(0, HISTORY_FOLD_LINES).join('\n') + `\n[${lines.length - HISTORY_FOLD_LINES} more lines]`;
      }
    }
    if (apart && !inside) gap(2);
    else if (tag === 'DIV' || tag === 'LI' || tag === 'TR' || isList) gap(1);
  };
  visit(root, 0, false);
  return out.replace(/^\n+/, '').trimEnd().replace(/\u00a0/g, ' ');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    historyCodeText, historySize, historyIsLong, historyWithoutTags, historyBlocks, historyRole,
    historyMarkdownOf, historyTyped, historyStepText, historyDay, historyPlainText,
  };
}
