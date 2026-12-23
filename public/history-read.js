// history-read.js: what a message of the history (jsonl-viewer.js) has besides
// its text: buttons that copy it or a code block, a fold for a long result,
// its time with what the step took, a line where a new day begins. And what
// Ctrl+C gives for a selection over several messages.
//
// A long history has tens of thousands of messages, so there is one listener
// for all, and what only shows under the pointer is worked out when it comes.
//
// Depends on globals: jsonlViewer, jsonlViewerBody (app.js), copyText
// (copy-text.js), formatEntryTimeTitle (jsonl-viewer.js), history-text.js.

// What is known of a message: { ids, ts, from, to, usage, markdown, typed }.
const historyFacts = new WeakMap();

let historyNoteTimer = 0;
/** A short word at the lower edge, which screen readers say too. */
function historySay(text) {
  const note = document.getElementById('history-note');
  note.textContent = globalThis.plainWords?.(text).text ?? text;
  clearTimeout(historyNoteTimer);
  historyNoteTimer = setTimeout(() => { note.textContent = ''; }, globalThis.noteTime?.(note.textContent) ?? 4000);
}

function historyCopyButton(name) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'jsonl-copy';
  button.ariaLabel = button.title = name;
  return button;
}

/** A code block in a box that also holds its button: the block itself scrolls. */
function historyCodeBox(pre) {
  const box = document.createElement('div');
  box.className = 'jsonl-code';
  if (pre.parentElement) pre.replaceWith(box);
  box.append(pre, historyCopyButton('Copy code'));
  return box;
}

function historySetFold(box, folded) {
  box.className = box.className.replace(' jsonl-folded', '') + (folded ? ' jsonl-folded' : '');
  const button = box.lastElementChild;
  button.ariaExpanded = String(!folded);
  button.textContent = folded ? `Show all: ${button.dataset.size}` : 'Show less';
}

const HISTORY_PIECE_CHARS = 20000; // of a text longer than two of these the browser lays out only the pieces in view

/** Where pieces of a long text end: after a line, or in one that is longer than a piece. */
function historyPieces(text, most = HISTORY_PIECE_CHARS) {
  const pieces = [];
  for (let from = 0; from < text.length;) {
    let to = text.length;
    if (to - from > most) {
      const nl = text.slice(from, from + most).lastIndexOf('\n'); // not in the text itself: it would look back to its start
      to = from + (nl === -1 ? most : nl + 1);
      if (nl === -1 && /[\ud800-\udbff]/.test(text[to - 1])) to++; // not inside a character
    }
    pieces.push(text.slice(from, to));
    from = to;
  }
  return pieces;
}

/** Puts a tool's output or input into its <pre>. Answers it as text. */
function historyFill(pre, content) {
  let text = content;
  if (typeof text !== 'string') try { text = JSON.stringify(content, null, 2); } catch { text = String(content); }
  text ??= '';
  if (text.length <= 2 * HISTORY_PIECE_CHARS) { pre.textContent = text; return text; }
  // The first one is what a folded output shows, and all that is laid out of it.
  const first = historyPieces(text.slice(0, HISTORY_PIECE_CHARS), HISTORY_PIECE_CHARS / 5)[0];
  for (const piece of [first, ...historyPieces(text.slice(first.length))]) {
    const el = document.createElement('span');
    el.className = 'jsonl-piece';
    el.style.containIntrinsicHeight = `auto ${(piece.split('\n').length - 1 || 1) * 1.4}em`;
    el.textContent = piece;
    pre.append(el);
  }
  return text;
}

/** box holds a <pre> with the text. A long one shows its first lines and its size. */
function historyFold(box, text) {
  const size = historySize(text);
  if (!historyIsLong(size, text)) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'jsonl-fold-btn';
  button.dataset.size = size.label;
  box.append(button);
  box.className += ' jsonl-long';
  historySetFold(box, true);
}

/** For the search: what it found has to be seen. */
function historyUnfold(node) {
  const box = node.closest('.jsonl-folded');
  if (box) historySetFold(box, false);
}

/**
 * The writer of one history. Its entries come newest first, also the ones that show nothing.
 * replies: message.id -> the usage of that answer, for all of its entries on the page. isLater: what comes now is newer than what is there.
 */
function createHistoryReader({ replies = new Map(), isLater = false } = {}) {
  let next = null;    // the assistant's message whose step began with the entry that comes now
  let day = null, dayMs = 0; // of the oldest message so far

  /** One answer of the model can be several entries, the last one has its whole count. They share it, so that it can still come. */
  function usageOf({ id, usage } = {}) {
    if (!usage || typeof usage !== 'object' || !id) return usage;
    const known = replies.get(id);
    if (!known) replies.set(id, { ...usage });
    else if (isLater) Object.assign(known, usage);
    return replies.get(id);
  }

  /** The elements for an entry: el, and in front of what follows it the line of a new day. */
  function take(entry, el, results) {
    const ms = Date.parse(entry.timestamp), role = historyRole(entry);
    if (next && role && ms) { next.from = ms; next = null; }
    if (!el) return null;
    const facts = { ids: entry._localCmd ? entry.uuids : [entry.uuid], ts: entry.timestamp, markdown: '', typed: historyTyped(entry) };
    historyFacts.set(el, facts);
    if (facts.typed) { el.className += ' jsonl-mine'; el.tabIndex = -1; }
    if (role) facts.markdown = historyMarkdownOf(entry);
    if (role || facts.typed) {
      // The page says it with the side and the ground. A user entry nobody typed is a hook, a skill, or the task of an agent.
      el.role = 'article';
      el.ariaLabel = facts.typed && !entry.isSidechain ? 'You' : role === 'assistant' || el.className.includes('jsonl-assistant') ? 'Claude' : 'To Claude';
    }
    if (role === 'assistant') {
      facts.usage = usageOf(entry.message);
      const call = historyBlocks(entry).findLast((block) => block.type === 'tool_use');
      const answered = call && results.has(call) ? Date.parse(results.at(call)) : NaN;
      if (answered) { facts.from = ms; facts.to = answered; } else if (!call) { facts.to = ms; next = facts; }
    }
    if (!ms) return el;
    const line = day !== null && historyDay(ms) !== day ? historyDayLine(dayMs) : null;
    day = historyDay(ms);
    dayMs = ms;
    return line ? [el, line] : el;
  }

  /** Of a page that has shown nothing yet: the first message that stands below it. */
  function follow(ms) { if (day === null) { day = historyDay(ms); dayMs = ms; } }

  return { take, follow, firstDay: () => (day === null ? null : historyDayLine(dayMs)) };
}

function historyDayLine(ms) {
  const line = document.createElement('div');
  line.className = 'jsonl-day';
  line.role = 'heading';
  line.ariaLevel = '3';
  line.textContent = entryTimeFormat('dayLine', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
  return line;
}

/** The messages a range reaches into, oldest first. Its edges can touch one without any of its text. */
function historyMessagesIn(range) {
  const found = [];
  for (const slice of jsonlViewerBody.querySelectorAll('.jsonl-slice')) {
    if (!range.intersectsNode(slice)) continue;
    for (const el of slice.children) if (historyFacts.has(el) && range.intersectsNode(el)) found.push(el);
  }
  return found.filter((el, i) => (i && i < found.length - 1) || historyTextIn(el, range));
}

function historyTextIn(el, range) {
  const { startContainer, startOffset, endContainer, endOffset } = range;
  return historyPlainText(el,
    (node) => node.data.slice(node === startContainer ? startOffset : 0, node === endContainer ? endOffset : undefined),
    (node) => range.intersectsNode(node));
}

/** What is selected in the history as a range, or null. */
function historySelection() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  return jsonlViewerBody.contains(range.commonAncestorContainer) ? range : null;
}

if (typeof document !== 'undefined') {
  const body = document.getElementById('jsonl-viewer-body');

  const stepOf = (el) => { const facts = historyFacts.get(el); return facts ? historyStepText(facts) : ''; };
  const entryOf = (target) => target.closest('.jsonl-entry');

  // The time says how long the step took, once it is pointed at.
  body.addEventListener('pointerover', (e) => {
    if (!e.target.classList.contains('jsonl-ts-msg')) return;
    const el = entryOf(e.target), facts = el && historyFacts.get(el);
    if (facts) e.target.title = [formatEntryTimeTitle(facts.ts), stepOf(el)].filter(Boolean).join('\n');
  });
  // With the keyboard it stands beside the time, and a screen reader says it with the button.
  body.addEventListener('focusin', (e) => {
    const el = entryOf(e.target), time = el && el.querySelector('.jsonl-ts-msg');
    if (!time) return;
    const step = stepOf(el);
    if (step) time.dataset.step = step;
    if (e.target.classList.contains('jsonl-copy')) e.target.ariaDescription = [time.textContent, step].filter(Boolean).join(', ');
  });

  async function copyFrom(button) {
    const box = button.closest('.code-block') || button.parentElement, isMessage = box.classList.contains('jsonl-entry');
    let text;
    if (isMessage) {
      text = historyFacts.get(box).markdown;
    } else {
      const pre = box.querySelector('pre');
      const lang = /language-(\S+)/.exec(pre.firstElementChild?.className || '')?.[1];
      text = historyCodeText(pre.textContent, { lang, read: pre.dataset.from === 'Read' });
    }
    if (!await copyText(text)) return; // it says so itself
    const done = button.matches('.code-block-copy') ? 'copied' : 'done';
    button.classList.add(done);
    setTimeout(() => button.classList.remove(done), 1500);
    historySay(isMessage ? 'Message copied' : 'Code copied');
  }

  // The Copy button of a code block is the one of all Markdown (viewer-toolbar.js), which
  // takes the text as it stands. Here the prompt of a command does not belong to it.
  body.addEventListener('click', (e) => {
    const button = e.target.closest('.code-block-copy');
    if (!button) return;
    e.stopPropagation();
    copyFrom(button);
  }, true);

  body.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.classList.contains('jsonl-copy')) copyFrom(button);
    else if (button.classList.contains('jsonl-fold-btn')) {
      const box = button.parentElement, place = historyPlace();
      historySetFold(box, !box.classList.contains('jsonl-folded'));
      // Folded from far down: its first line comes back into view.
      if (box.getBoundingClientRect().top < body.getBoundingClientRect().top) historyGoTo({ entry: box, from: 40 });
      else historyGoTo(place);
    }
  });

  document.addEventListener('copy', (e) => {
    const range = !e.defaultPrevented && jsonlViewer.getClientRects().length && historySelection();
    if (!range || (e.target.closest && e.target.closest('input, textarea'))) return;
    const messages = historyMessagesIn(range);
    if (messages.length < 2) return; // the browser does that well
    e.clipboardData.setData('text/plain', messages.map((el, i) => (i && i < messages.length - 1 ? historyPlainText(el) : historyTextIn(el, range))).filter(Boolean).join('\n\n'));
    e.preventDefault();
  });
}
