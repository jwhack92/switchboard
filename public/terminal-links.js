// Clickable file paths in terminal output, for the references a CLI prints as
// plain text rather than as an OSC 8 hyperlink.
//
// Everything here works on xterm's buffer cells and never rewrites the PTY
// stream: the text on screen is exactly what the program wrote, and a link is
// only a range of cells laid over it.
//
// Nothing is opened on the strength of the text alone. `resolve` (the main
// process, terminal-file-links.js) parses each candidate and stats it, so a
// path that does not exist is never underlined and never clicked open. That
// also means detection can afford to be generous: a false positive costs one
// stat, not a wrong file.
(function (root) {
  // How a name can be written otherwise, and names that the edge of the window cut.
  const { readings, choose, unbalanced, placesNamed } = typeof module !== 'undefined' && module.exports ? require('./reference-shapes.js') : root.ReferenceShapes;
  const { cutTokens, paragraphOf } = typeof module !== 'undefined' && module.exports ? require('./cut-rows.js') : root.CutRows;
  const ABSOLUTE = /^(?:\/(?![/\\])|~[/\\]|[a-z]:[/\\]|(?:file|vscode|vscode-insiders|cursor|windsurf):\/\/)/i;
  // `:12`, `:12:3`, `:300-320` or `#L10-L20` after a name.
  const LOCATION = /(?::\d+(?::\d+)?(?:-\d+(?::\d+)?)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;
  // A tool line such as `Update(src/app.js)`, or one cut at its first space.
  const CALL = /^[A-Za-z][\w-]*\(((?:[^()]|\([^()]*\))*)\)?$/;

  // A shape worth asking main about. Main decides where a relative name may
  // point and whether there is a file there, so this can afford to be generous.
  function looksLikeFile(value) {
    if (typeof value !== 'string' || !value || value.length > 4096) return false;
    if (ABSOLUTE.test(value)) return true;
    const name = value.replace(LOCATION, '');
    if (/^[-~\\/]|[*?"<>|\x00-\x1f\x7f]/.test(name) || /^[a-z][a-z\d+.-]*:/i.test(name)) return false;
    if (/[\\/]/.test(name)) return /\p{L}/u.test(name);
    // `user@host.com` is an address; a leading `@` is a mention of a file.
    if (name.indexOf('@') > 0) return false;
    return /[^.]\.[a-z][\w-]{0,15}$/i.test(name) || /^\.[a-z_][\w.-]*$/i.test(name)
      || /^(?:README|LICENSE|Makefile|Dockerfile|CHANGELOG)$/.test(name);
  }

  function findFileReferences(text) {
    const references = [];
    const occupied = [];
    const add = (value, start, quoted = false) => {
      if (!quoted) {
        const leading = value.match(/^[([{*]+/)?.[0].length || 0;
        value = value.slice(leading); start += leading;
        value = value.replace(/[.,;:!?*]+$/, '');
        value = unbalanced(value, null);
        const inner = value.match(CALL)?.[1].replace(/[.,;:!?*]+$/, '');
        if (inner && looksLikeFile(inner)) { start += value.indexOf('(') + 1; value = inner; }
      }
      if (looksLikeFile(value)) references.push({ reference: value, start, end: start + value.length });
    };
    // A Markdown link is matched first so a target containing spaces survives
    // and its label is not read as a second path.
    const markdown = /\[[^\]\r\n]{0,1000}\]\((<[^>\r\n]{1,4096}>|[^)\r\n]{1,4096})\)/g;
    for (const match of text.matchAll(markdown)) {
      const target = match[1];
      const start = match.index + match[0].indexOf('](') + 2;
      occupied.push([match.index, match.index + match[0].length]);
      add(target.startsWith('<') ? target.slice(1, -1) : target, start + (target.startsWith('<') ? 1 : 0), true);
    }
    const tokens = /(?<![\p{L}\p{N}])(?:"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`|<([^<>\r\n]+)>)|[^\s"'`<>]+/gu;
    for (const match of text.matchAll(tokens)) {
      if (occupied.some(([start, end]) => match.index < end && match.index + match[0].length > start)) continue;
      const quoted = match.slice(1).find(value => value !== undefined);
      add(quoted ?? match[0], match.index + (quoted !== undefined ? 1 : 0), quoted !== undefined);
    }
    return references.sort((a, b) => a.start - b.start);
  }

  /** Every reading of a text, the fullest first; `chooseReadings` keeps those that are there. */
  const findReadings = text => readings(text, findFileReferences(text), looksLikeFile);

  // Rebuild the logical (pre-wrap) line that row `y` belongs to, plus the cell
  // each character occupies, so a match's range can be expressed in display
  // cells — which is not the same as string indices once wide or combining
  // characters are involved.
  function logicalLine(terminal, y) {
    const buffer = terminal.buffer.active;
    let first = y - 1;
    if (!buffer.getLine(first)) return null;
    while (first > 0 && y - first <= 16 && buffer.getLine(first)?.isWrapped) first--;
    const positions = [];
    let text = '';
    const cell = buffer.getNullCell();
    for (let row = first; row < buffer.length && row < first + 32 && text.length < 8192; row++) {
      const line = buffer.getLine(row);
      if (!line || (row > first && !line.isWrapped)) break;
      const next = buffer.getLine(row + 1);
      for (let x = 0; x < line.length; x++) {
        line.getCell(x, cell);
        const width = cell.getWidth();
        if (!width) continue;
        const chars = cell.getChars();
        // A wide character can wrap early, leaving a padding cell behind.
        if (!chars && x === line.length - 1 && next?.isWrapped && next.getCell(0)?.getWidth() === 2) continue;
        const value = chars || ' ';
        const position = { start: { x: x + 1, y: row + 1 }, end: { x: x + width, y: row + 1 } };
        for (let i = 0; i < value.length; i++) positions.push(position);
        text += value;
      }
    }
    return { text, positions, first, cols: terminal.cols, buffer };
  }

  /** The same for the same words at the same places. */
  const whereCut = cuts => JSON.stringify(cuts.map(({ text, positions }) => [text, positions[0].start, positions.at(-1).end]));

  // The places that the text of a row names, for the names in it that have none:
  // `near` are those of its own paragraph, `around` those of the rows beside it.
  const ROWS_AROUND = 12;
  const MOST_AROUND = 8;
  const MOST_CUT = 12;   // words put together again in one paragraph: a sentence has a few, a list of files one at every row
  const MAY_BE_FULL = /(?:^|[^a-z0-9])(?:[a-z]:[\\/]|~[\\/])|(?:^|[\s"'`(<=[])\/\w|file:\/\//i;
  /** `said`: the readings of the paragraph. */
  function placesFor(terminal, y, paragraph, said) {
    const buffer = terminal.buffer.active;
    const seen = new Map();
    // One that the edge cut is there whole and in halves, which are hardly ever a folder.
    const named = (rows, whole) => {
      const cuts = [];
      for (const row of rows) if (cuts.length < MOST_CUT) cuts.push(...cutTokens(terminal, row, seen).filter(cut => /[\\/]/.test(cut.text)));
      return placesNamed([...cuts.slice(0, MOST_CUT).flatMap(cut => findReadings(cut.text)), ...whole]);
    };
    const { top, bottom } = paragraph || { top: y, bottom: y };
    const rows = [];
    for (let at = top; at <= bottom; at++) if (/[\\/]/.test(buffer.getLine(at - 1)?.translateToString(true))) rows.push(at);
    rows.sort((a, b) => Math.abs(a - y) - Math.abs(b - y));
    const near = rows.length ? named(rows, said) : [];
    const around = [];
    for (let step = 1; step <= ROWS_AROUND && around.length < MOST_AROUND; step++) {
      for (const at of [top - step, bottom + step]) {
        const text = at >= 1 ? buffer.getLine(at - 1)?.translateToString(true) : '';
        // Only a full path counts from here.
        if (!text || !MAY_BE_FULL.test(text)) continue;
        for (const place of named([at], findReadings(text))) {
          if (ABSOLUTE.test(place) && !near.includes(place) && !around.includes(place)) around.push(place);
        }
      }
    }
    return { ...(near.length ? { near } : {}), ...(around.length ? { around: around.slice(0, MOST_AROUND) } : {}) };
  }

  // Open the file an answer names, or ask which one when it names several.
  // The session is read at click time, not at creation: a session's id is
  // replaced once the real one is detected and again on a fork (public/app.js
  // rekeying). The third argument carries line, column and endLine; an opener
  // that ignores it just opens the file at the top.
  function follow(event, target, { getSession, openFile, chooseFile }) {
    const open = picked => openFile(getSession().sessionId, picked.filePath, picked);
    return target.choices ? chooseFile(event, target, open) : open(target);
  }

  // How long a line's absolute paths wait for its relative names.
  const SLOW_MS = 80;
  const BATCH = 32; // what main takes in one call
  const MAX_READINGS = 128;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // An xterm link provider for paths in the buffer. `resolve` is async, so the
  // line is re-read once it answers: output that has already been replaced must
  // not get a link pointing at what used to be there. `getContext` says what a
  // relative name is resolved for; it is part of the cache key. The reply is undefined,
  // and not empty, when the text changed meanwhile.
  function createFileLinkProvider(terminal, { getSession, resolve, openFile, getContext = () => null, chooseFile = () => {},
    showTooltip = () => {}, hideTooltip = () => {} }) {
    const cache = new Map();
    let disposed = false;
    let latest = 0;
    return {
      dispose() { disposed = true; cache.clear(); hideTooltip(); },
      async provideLinks(y, callback) {
        if (disposed) { callback([]); return; }
        const context = logicalLine(terminal, y);
        if (!context || disposed) { callback([]); return; }
        const cuts = cutTokens(terminal, y);
        const placed = (line, list) => list.map(({ reference, start, end }) => {
          const range = { start: line.positions[start]?.start, end: line.positions[end - 1]?.end };
          // As one number, so that places in different rows can be compared.
          const at = place => (place ? place.y * (terminal.cols + 1) + place.x : NaN);
          return { reference, range, start: at(range.start), end: at(range.end) + 1 };
        });
        const paragraph = paragraphOf(terminal, y);
        const isBroken = match => match.range.start?.y !== match.range.end?.y;
        // With the whole paragraph: a name with spaces can go over two rows, and whether it is one is seen best there.
        const said = paragraph ? findReadings(paragraph.text) : [];
        const spaced = paragraph ? placed(paragraph, said.filter(one => /\s/.test(one.reference))).filter(match => /\s/.test(match.reference)) : [];
        const matches = [
          ...cuts.flatMap(cut => placed(cut, findReadings(cut.text)).filter(isBroken)),
          ...spaced,
          ...placed(context, findReadings(context.text)),
        ].filter(match => match.range.start?.y <= y && match.range.end?.y >= y).slice(0, MAX_READINGS);
        const scope = getContext();
        const scopeKey = JSON.stringify(scope);
        const askBatch = (references, about) => {
          const key = JSON.stringify([about, references]);
          let cached = cache.get(key);
          if (!cached || cached.until < Date.now()) {
            const promise = Promise.resolve().then(() => resolve(references, about)).catch(() => []);
            cached = { promise, until: Date.now() + 1500 };
            cache.set(key, cached);
            if (cache.size > 128) cache.delete(cache.keys().next().value);
          }
          return cached.promise;
        };
        const ask = async (references, about) => {
          const batches = [];
          for (let i = 0; i < references.length; i += BATCH) batches.push(askBatch(references.slice(i, i + BATCH), about).then(all => all || []));
          return (await Promise.all(batches)).flat();
        };
        const unchanged = () => {
          if (disposed || JSON.stringify(getContext()) !== scopeKey) return false;
          const current = logicalLine(terminal, y);
          return !!current && current.text === context.text &&
            current.first === context.first && current.cols === context.cols && current.buffer === context.buffer
            && whereCut(cutTokens(terminal, y)) === whereCut(cuts)
            && (!matches.some(isBroken) || paragraphOf(terminal, y)?.text === paragraph?.text);
        };
        const isThere = ({ reference }) => !!(targets.get(reference)?.filePath || targets.get(reference)?.choices?.length);
        const linksFor = targets => choose(matches, isThere).map(match => {
          const target = targets.get(match.reference);
          return { text: match.reference, kind: target.directory ? 'folder' : 'file',
            range: match.range,
            // Dragging over a part of it selects that part: no click on the link.
            activate: event => { hideTooltip(); if (terminal.hasSelection() && !event?.fromMenu) return; return follow(event, target, { getSession, openFile, chooseFile }); },
            hover: event => showTooltip(event, formatTarget(target)),
            leave: hideTooltip,
            dispose: hideTooltip,
          };
        });

        // Relative names may wait for an index; absolute paths do not wait for
        // them. xterm replaces a provider's reply when it is called back again
        // (Linkifier._askForLink), and keeps the replies of the last line only.
        const request = ++latest;
        const groups = [true, false].map(absolute => [...new Set(matches.map(match => match.reference))]
          .filter(reference => ABSOLUTE.test(reference) === absolute));
        const targets = new Map();
        // A full path needs no place to lie in.
        const places = groups[1].length ? placesFor(terminal, y, paragraph, said) : {};
        const asked = groups.map((references, n) => ask(references, n ? { ...scope, ...places } : scope).then(answers =>
          references.forEach((reference, index) => targets.set(reference, answers?.[index]))));
        const all = Promise.all(asked);
        let replied = false;
        await asked[0];
        if (groups[0].length && groups[1].length && !await Promise.race([all.then(() => true), pause(SLOW_MS)])) {
          callback(unchanged() ? linksFor(targets) : undefined);
          replied = true;
        }
        await all;
        if (replied && request !== latest) return;
        callback(unchanged() ? linksFor(targets) : undefined);
      },
    };
  }

  function formatTarget(target) {
    if (target.choices) return target.choices.map(formatTarget).join('\n');
    if (target.directory) return target.filePath.replace(/[\\/]?$/, target.filePath.includes('\\') ? '\\' : '/');
    if (!target.line) return target.filePath;
    const range = target.endLine > target.line;
    // A range without a column of its own reads `:300-320`.
    const column = target.column && !(range && target.column === 1) ? `:${target.column}` : '';
    return `${target.filePath}:${target.line}${column}${range ? `-${target.endLine}` : ''}`;
  }

  // The counterpart for links the program marks up itself (OSC 8) and for web
  // links: xterm hands over a URI, and the same validation decides whether it
  // opens a local file, opens externally, or does nothing at all.
  function createLinkHandler({ getSession, resolve, openFile, openExternal, showTooltip, hideTooltip,
    getContext = () => null, chooseFile = () => {} }) {
    let generation = 0;
    let disposed = false;
    let hovered = null;
    const cache = new Map();
    const keyFor = uri => JSON.stringify([getContext(), uri]);
    const targetFor = (uri, key) => {
      if (/^https?:\/\//i.test(uri)) return Promise.resolve({ url: uri });
      if (!looksLikeFile(uri)) return Promise.resolve(null);
      let cached = cache.get(key);
      if (!cached || cached.until < Date.now()) {
        const context = getContext();
        cached = { until: Date.now() + 1500,
          promise: Promise.resolve().then(() => resolve([uri], context)).then(targets => targets?.[0] || null).catch(() => null) };
        cache.set(key, cached);
        if (cache.size > 64) cache.delete(cache.keys().next().value);
      }
      return cached.promise;
    };
    const leave = () => { generation++; hovered = null; hideTooltip(); };
    return {
      async activate(event, uri) {
        if (disposed) return;
        const key = keyFor(uri);
        // Use the same target that was shown on hover, including its location.
        const targetPromise = hovered?.key === key ? hovered.promise : targetFor(uri, key);
        leave();
        const target = await targetPromise;
        if (disposed || !target || keyFor(uri) !== key) return;
        if (target.url) await openExternal(target.url);
        else if (target.filePath || target.choices?.length) await follow(event, target, { getSession, openFile, chooseFile });
      },
      async hover(event, uri) {
        leave();
        if (disposed) return;
        const version = generation;
        const key = keyFor(uri);
        const promise = targetFor(uri, key);
        hovered = { key, promise };
        const target = await promise;
        if (disposed || version !== generation || keyFor(uri) !== key) return;
        if (target?.choices && !target.choices.length) showTooltip(event, `Not found before the search stopped: ${uri}`);
        else if (target) showTooltip(event, target.url || formatTarget(target));
        else if (looksLikeFile(uri)) showTooltip(event, `File unavailable: ${uri}`);
      },
      leave,
      dispose() { disposed = true; leave(); cache.clear(); },
    };
  }

  // A tooltip showing the full destination. It is positioned in viewport
  // coordinates, so it needs `.terminal-link-tooltip { position: fixed }` from
  // the stylesheet; without that rule it would lay itself out inside the
  // terminal instead of floating over it. `hint` says what a click does, apart
  // from the text, which is the program's. It lies over the terminal, so it is
  // for a pointer that rests on the link, not for one that passes.
  const REST_MS = 400;
  function createTooltip(container) {
    const doc = container.ownerDocument;
    const view = doc.defaultView;
    let element = null;
    let disposed = false;
    let timer = null;
    const hide = () => { clearTimeout(timer); element?.remove(); element = null; };
    function draw(event, text, hint) {
      if (disposed || !container.isConnected) return;
      element = doc.createElement('div');
      element.className = 'xterm-hover terminal-link-tooltip';
      element.setAttribute('role', 'tooltip');
      element.textContent = text;
      if (hint) {
        const line = doc.createElement('div');
        line.className = 'terminal-link-hint';
        line.textContent = hint;
        element.appendChild(line);
      }
      element.style.left = '0px';
      element.style.top = '0px';
      (container.querySelector('.xterm') || container).appendChild(element);
      const rect = element.getBoundingClientRect();
      const x = Math.max(8, Math.min(event.clientX + 12, view.innerWidth - rect.width - 8));
      let y = event.clientY + 20;
      if (y + rect.height > view.innerHeight - 8) y = event.clientY - rect.height - 12;
      element.style.left = `${x}px`;
      element.style.top = `${Math.max(8, y)}px`;
    }
    return {
      show(event, text, hint = '') {
        hide();
        if (!disposed) timer = setTimeout(draw, REST_MS, event, text, hint);
      },
      hide,
      dispose() { disposed = true; hide(); },
    };
  }

  const api = { findFileReferences, findReadings, chooseReadings: choose, placesNamed, createFileLinkProvider, createLinkHandler, createTooltip, formatTarget };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TerminalFileLinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
