// plan-parser.js — plan-tracker.md and todos.md as data.
//
// One file for both sides: the renderer loads it as a classic script (the
// functions land on window), main requires it (module.exports). Keeping a
// single parser means the page, the file watcher and the tests agree on what
// a phase, an item and a tick are.
//
// A tracker is markdown: every level-2 heading is a phase, the "- [ ]" lines
// ("1. [ ]" too) under it are its items. A heading may carry its own checkbox
// ("## [x] Phase 1: …"). A phase is done when its heading is ticked, or when
// it has items and all of them are ticked. A tracker with no level-2 headings
// is read as one phase per top-level item. A todo file is just its items.

(function (root) {
  const CHECKBOX_RE = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)( |x|X)(\]\s*)(.*)$/;
  const HEADING_RE = /^(#{1,6})(\s+)(?:\[( |x|X)\]\s+)?(.*)$/;

  function splitLines(text) {
    return String(text || '').split(/\r?\n/);
  }

  /**
   * Which lines are in a ``` or ~~~ block, its two ends too: a "- [ ]" or a "##"
   * there is an example, not an item. A block that is never closed is none, or a
   * forgotten end would hide everything below it.
   */
  function codeLines(lines) {
    const inCode = lines.map(() => false);
    for (let i = 0; i < lines.length; i++) {
      const [, mark] = /^\s*(`{3,}(?!.*`)|~{3,})/.exec(lines[i]) || [];
      if (!mark) continue;
      const isEnd = (line) => {
        const text = line.trim();
        return text.length >= mark.length && text === mark[0].repeat(text.length);
      };
      const end = lines.findIndex((line, at) => at > i && isEnd(line));
      if (end === -1) continue;
      inCode.fill(true, i, end + 1);
      i = end;
    }
    return inCode;
  }

  /** The content with line `lineNo` replaced. Every other line keeps its text and its own line end. */
  function withLine(content, lineNo, line) {
    // The brackets keep the line ends in the array: line n is at 2 * n.
    const parts = String(content).split(/(\r?\n)/);
    parts[2 * lineNo] = line;
    return parts.join('');
  }

  /**
   * What a line is, without its tick: "- text" for an item, "## title" for a
   * heading, null for the rest. The page sends an item's key back with its line
   * number, because the file may have moved on since the page read it.
   */
  function lineKey(line) {
    const m = line.match(CHECKBOX_RE);
    if (m) return `- ${m[4].trim()}`;
    const h = line.match(HEADING_RE);
    return h ? `${h[1]} ${h[4].trim()}` : null;
  }

  /**
   * The line that holds `key`: lineNo when it still does, else the only line
   * that does. -1 when there is none, or more than one to choose from.
   */
  function findLine(content, lineNo, key) {
    const lines = splitLines(content);
    const inCode = codeLines(lines);
    const keys = lines.map((line, i) => (inCode[i] ? null : lineKey(line)));
    if (typeof key !== 'string') return -1;
    if (keys[lineNo] === key) return lineNo;
    const first = keys.indexOf(key);
    return first === keys.lastIndexOf(key) ? first : -1;
  }

  function itemAt(lines, i) {
    const m = lines[i].match(CHECKBOX_RE);
    return m ? { line: i, key: lineKey(lines[i]), text: m[4].trim(), done: m[2] !== ' ' } : null;
  }

  function parsePlan(content) {
    const phases = [];
    if (!content) return { phases, done: 0, total: 0, next: null };
    const lines = splitLines(content);
    const inCode = codeLines(lines);
    let current = null;
    let sawHeading = false;
    for (let i = 0; i < lines.length; i++) {
      if (inCode[i]) continue;
      const h = lines[i].match(HEADING_RE);
      if (h && h[1].length === 2) {
        sawHeading = true;
        current = { title: h[4].trim(), line: i, key: lineKey(lines[i]), headingDone: h[3] ? h[3] !== ' ' : null, items: [] };
        phases.push(current);
        continue;
      }
      const item = itemAt(lines, i);
      if (item && current) current.items.push(item);
    }
    if (!sawHeading) {
      // No phases written yet: each top-level item stands for one.
      for (let i = 0; i < lines.length; i++) {
        const item = inCode[i] ? null : itemAt(lines, i);
        if (item && !/^\s/.test(lines[i])) phases.push({ title: item.text, line: i, key: item.key, headingDone: item.done, items: [], single: true });
      }
    }
    for (const p of phases) {
      p.ticked = p.items.filter(it => it.done).length;
      p.done = p.headingDone === true || (p.headingDone === null && p.items.length > 0 && p.items.every(it => it.done));
    }
    const done = phases.filter(p => p.done).length;
    const next = phases.find(p => !p.done) || null;
    return { phases, done, total: phases.length, next };
  }

  function parseTodos(content) {
    const items = [];
    if (!content) return items;
    const lines = splitLines(content);
    const inCode = codeLines(lines);
    for (let i = 0; i < lines.length; i++) {
      const item = inCode[i] ? null : itemAt(lines, i);
      if (item) items.push(item);
    }
    return items;
  }

  /**
   * Tick or untick one line: an item, or a heading (a heading without a
   * checkbox gets one). Returns { ok, content, text } and leaves other lines
   * byte-for-byte alone.
   */
  function toggleLine(content, lineNo, done) {
    const lines = splitLines(content);
    const line = lines[lineNo];
    if (line === undefined) return { ok: false, content, text: null };
    const item = line.match(CHECKBOX_RE);
    if (item) {
      const next = `${item[1]}${done ? 'x' : ' '}${item[3]}${item[4]}`;
      return { ok: true, content: withLine(content, lineNo, next), text: item[4].trim() };
    }
    const h = line.match(HEADING_RE);
    if (h) {
      const next = `${h[1]}${h[2]}[${done ? 'x' : ' '}] ${h[4]}`;
      return { ok: true, content: withLine(content, lineNo, next), text: h[4].trim() };
    }
    return { ok: false, content, text: null };
  }

  /** Replace the text of one checkbox line, keeping its indent, bullet and tick. */
  function setLineText(content, lineNo, text) {
    const lines = splitLines(content);
    const line = lines[lineNo];
    const item = line === undefined ? null : line.match(CHECKBOX_RE);
    const clean = String(text || '').trim();
    if (!item || !clean) return { ok: false, content, text: null };
    const next = `${item[1]}${item[2]}${item[3]}${clean}`;
    return { ok: true, content: withLine(content, lineNo, next), text: clean, previous: item[4].trim() };
  }

  /** Append "- [ ] text" at the end, starting the file with a heading when it is empty. */
  function appendItem(content, text, heading) {
    let out = String(content || '');
    // The line end the file already uses: a "\n" added to a CRLF file mixes them.
    const eol = (/\r?\n/.exec(out) || ['\n'])[0];
    if (!out.trim()) out = heading ? `# ${heading}${eol}${eol}` : '';
    if (out && !out.endsWith('\n')) out += eol;
    return out + `- [ ] ${String(text).trim()}${eol}`;
  }

  /** Item texts that are ticked, for diffing two versions of a file. */
  function tickedTexts(content) {
    const out = new Set();
    for (const it of parseTodos(content)) if (it.done) out.add(it.text);
    for (const p of parsePlan(content).phases) if (p.headingDone === true || p.single && p.headingDone) out.add(p.title);
    return out;
  }

  const api = { CHECKBOX_RE, HEADING_RE, parsePlan, parseTodos, lineKey, findLine, toggleLine, setLineText, appendItem, tickedTexts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
