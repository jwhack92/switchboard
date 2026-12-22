// The find bar of a rendered view: the Markdown preview and the JSON reader.
// Matches are painted with the CSS Custom Highlight API, so the page itself is
// not changed.
(function (root) {
  const matcher = typeof module !== 'undefined' && module.exports ? require('./find-matches.js') : root.FindMatches;

  const BLOCKS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
    'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'LI', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE',
    'TD', 'TH', 'TR', 'UL']);

  /** The text under `container` as one string, a newline between blocks, and where each text node starts in it. */
  function textIndex(container) {
    const parts = [];
    let text = '';
    let cut = false;
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3 && child.data) {
          if (cut && text) text += '\n';
          cut = false;
          parts.push({ node: child, start: text.length });
          text += child.data;
        } else if (child.nodeType === 1) {
          const block = BLOCKS.has(child.tagName);
          cut ||= block;
          walk(child);
          cut ||= block;
        }
      }
    };
    walk(container);
    return { text, parts };
  }

  /** A match `[from, to]` of that string, as the two ends of a DOM range. */
  function locate(parts, [from, to]) {
    const partAt = position => {
      let low = 0;
      let high = parts.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (parts[middle].start <= position) low = middle;
        else high = middle - 1;
      }
      return parts[low];
    };
    const start = partAt(from);
    const end = partAt(to - 1);
    return {
      start: start.node, startOffset: Math.min(from - start.start, start.node.data.length),
      end: end.node, endOffset: Math.min(to - end.start, end.node.data.length),
    };
  }

  // The highlight names are the window's, so every open bar is painted together.
  const painted = new Map();

  function paint() {
    const registry = root.CSS?.highlights;
    if (!registry || !root.Highlight) return;
    const all = [];
    const current = [];
    for (const one of painted.values()) {
      all.push(...one.ranges);
      if (one.current) current.push(one.current);
    }
    registry.set('find-match', new root.Highlight(...all));
    const top = new root.Highlight(...current);
    top.priority = 1;
    registry.set('find-match-active', top);
  }

  /** A find bar for `target`, shown over its top right corner. */
  function create(target) {
    const document = root.document;
    const make = (tag, className, text) => {
      const element = document.createElement(tag);
      element.className = className;
      if (text) element.textContent = text;
      return element;
    };
    const anchor = make('div', 'find-anchor');
    const bar = make('div', 'terminal-search-bar');
    bar.style.display = 'none';
    const input = make('input', 'terminal-search-input');
    input.type = 'text';
    input.placeholder = 'Find…';
    input.setAttribute('aria-label', 'Find in the preview');
    bar.appendChild(input);
    const count = make('span', 'terminal-search-count');
    count.setAttribute('role', 'status');
    bar.appendChild(count);
    const button = (className, title, text, run) => {
      const element = make('button', className, text);
      element.type = 'button';
      element.title = title;
      element.setAttribute('aria-label', title.split(' ')[0]);    // the text is only a sign
      element.addEventListener('click', run);
      bar.appendChild(element);
    };
    button('terminal-search-prev', 'Previous (Shift+Enter)', '\u25B2', () => goTo(active - 1));
    button('terminal-search-next', 'Next (Enter)', '\u25BC', () => goTo(active + 1));
    button('terminal-search-close', 'Close (Escape)', '\u00D7', () => close());
    anchor.appendChild(bar);
    target.parentElement.insertBefore(anchor, target);

    let ranges = [];
    let active = -1;
    let limited = false;
    const isOpen = () => bar.style.display !== 'none';

    function show() {
      if (ranges.length) painted.set(bar, { ranges, current: ranges[active] });
      else painted.delete(bar);
      paint();
      const total = `${ranges.length}${limited ? '+' : ''}`;
      count.textContent = !input.value ? '' : !ranges.length ? 'No results'
        : active < 0 ? `${total} found` : `${active + 1} of ${total}`;
    }

    function search() {
      ranges = [];
      active = -1;
      limited = false;
      const query = input.value;
      if (!query) return show();
      let shut = false;
      if (target.classList.contains('json-reader')) {
        const pattern = matcher.patternFor(query);
        shut = !!root.JsonReader?.openMatches(target, text => pattern.test(text));
      }
      const index = textIndex(target);
      const found = matcher.findMatches(index.text, query);
      limited = found.limited || shut;
      ranges = found.matches.map(match => {
        const at = locate(index.parts, match);
        const range = document.createRange();
        range.setStart(at.start, at.startOffset);
        range.setEnd(at.end, at.endOffset);
        return range;
      });
      show();
    }

    // By hand: scrollIntoView would also shift the app around the view.
    function reveal(range) {
      const node = range.startContainer.parentElement;
      for (let el = node; el && el !== target; el = el.parentElement) {
        if (el.tagName === 'DETAILS' && !el.open && !el.querySelector(':scope > summary')?.contains(node)) el.open = true;
      }
      for (let el = node; el; el = el.parentElement) {
        const box = el.getBoundingClientRect();
        const at = range.getBoundingClientRect();
        if (el.scrollHeight > el.clientHeight && (at.top < box.top || at.bottom > box.bottom)) {
          el.scrollTop += at.top - box.top - el.clientHeight / 2;
        }
        if (el.scrollWidth > el.clientWidth && (at.left < box.left || at.right > box.right)) {
          el.scrollLeft += at.left - box.left - el.clientWidth / 2;
        }
        if (el === target) break;
      }
    }

    function goTo(index) {
      if (!ranges.length) return;
      active = ((index % ranges.length) + ranges.length) % ranges.length;
      reveal(ranges[active]);
      show();
    }

    function open() {
      const selection = root.getSelection?.();
      const picked = selection && !selection.isCollapsed && target.contains(selection.anchorNode) ? String(selection) : '';
      bar.style.display = 'flex';
      if (picked && !picked.includes('\n')) input.value = picked;
      input.focus();
      input.select();
      search();
      goTo(0);
    }

    function close({ focus = true } = {}) {
      if (!isOpen()) return;
      bar.style.display = 'none';
      input.value = '';
      ranges = [];
      active = -1;
      show();
      if (focus) target.focus({ preventScroll: true });
    }

    /** The view was drawn again: search it again, without moving it. */
    function refresh() {
      if (!isOpen()) return;
      const at = active;
      search();
      if (ranges.length) active = Math.min(Math.max(at, 0), ranges.length - 1);
      show();
    }

    input.addEventListener('input', () => { search(); goTo(0); });
    input.addEventListener('keydown', e => {
      const find = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f';
      if (e.key !== 'Escape' && e.key !== 'Enter' && !find) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') close();
      else if (find) input.select();
      else goTo(active + (e.shiftKey ? -1 : 1));
    });

    return { open, close, refresh };
  }

  const api = { create, textIndex, locate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FindInView = api;
})(typeof window !== 'undefined' ? window : globalThis);
