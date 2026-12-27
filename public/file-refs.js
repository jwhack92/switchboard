// File references shown in the window: the list for a name with several matches,
// and the links, headings and images of a rendered document or message.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const links = node ? require('./terminal-links.js') : root.TerminalFileLinks;
  const { localImageUrl } = node ? require('./markdown-sanitize.js') : root;

  function menuPosition(event) {
    if (event?.clientX || event?.clientY) return { x: event.clientX, y: event.clientY };
    const rect = event?.target?.getBoundingClientRect?.();
    return rect ? { x: rect.left, y: rect.bottom + 4 } : { x: 20, y: 20 };
  }

  function headOf(answer, choices) {
    if (answer.guessed) return 'Guessed from recent projects';
    if (answer.worktrees) return 'Only in another worktree';
    if (answer.beside) return 'In a folder beside this project';
    const kind = choices.every(choice => choice.directory) ? 'folder' : 'file';
    return choices.length > 1 ? `Open which ${kind}?` : `Open this ${kind}?`;
  }

  /**
   * The list for an answer with `choices` (terminal-file-links.js). `open` is
   * called with the picked choice and never before. `ui` stands in for the page
   * and the shared menu in tests.
   */
  function chooseFile(event, answer, open, ui = {}) {
    const choices = answer?.choices || [];
    if (!choices.length) return null;
    const doc = ui.document || root.document;
    const show = ui.showContextMenu || root.showContextMenu;
    const close = ui.closeContextMenu || root.closeContextMenu;
    const place = ui.placeMenu || root.placeMenu;
    const previous = doc.activeElement;
    const restore = () => { if (previous?.isConnected !== false) previous?.focus?.(); };

    const left = [
      answer.more ? `and ${answer.more} more` : '',
      answer.partial ? 'The search stopped early; there may be others' : '',
    ].filter(Boolean).join('. ');
    const position = menuPosition(event);
    const menu = show([
      { head: headOf(answer, choices) },
      // Empty here and filled below: a path goes in as text, never as markup.
      ...choices.map(choice => ({ label: '', hint: ' ', onClick: () => { restore(); open(choice); } })),
      ...(left ? [{ label: left, disabled: true }] : []),
    ], position);
    menu.classList.add('file-choice-menu');

    const rows = [...menu.querySelectorAll('.ctx-item')].slice(0, choices.length);
    rows.forEach((row, index) => {
      const choice = choices[index];
      const filePath = doc.createElement('bdi');
      filePath.dir = 'ltr';
      filePath.textContent = choice.filePath;
      const label = row.querySelector('.ctx-label');
      label.textContent = '';
      label.appendChild(filePath);
      row.querySelector('.ctx-hint').textContent = choice.label || '';
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.title = links.formatTarget(choice);
    });

    // On the window, so it runs before the menu's own Escape handler on the
    // document, which would stop the event and leave focus on a removed row.
    const view = doc.defaultView;
    const onKey = e => {
      const at = rows.indexOf(doc.activeElement);
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (e.key !== 'Escape' && (at < 0 || !(step || e.key === 'Enter' || e.key === ' '))) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { close(); restore(); }
      else if (step) rows[(at + step + rows.length) % rows.length].focus();
      else rows[at].click();
    };
    view.addEventListener('keydown', onKey, true);
    const remove = menu.remove.bind(menu);
    menu.remove = () => { view.removeEventListener('keydown', onKey, true); remove(); };

    place?.(menu, position);
    rows[0].focus();
    return menu;
  }

  // ── References in rendered Markdown and messages ──────────────────

  const BATCH = 32; // what main takes in one call
  const MOST_GROUPS = 40; // calls for what came into view at once; the texts after these go without what stands beside them
  // When to look again for a name the search did not get to: the first look in a
  // large tree also reads the tree.
  const LOOK_AGAIN_MS = [2000, 4000, 8000];
  const HEADINGS = 'h1, h2, h3, h4, h5, h6';
  // A drive letter is a path; marked writes its backslash as %5C.
  const SCHEME = /^(?:(?![a-z]:(?:[\\/]|%5c))[a-z][a-z\d+.-]*:|[\\/]{2})/i;
  // An absolute path may hold spaces, so it is read the way a quoted one is.
  const ABSOLUTE = /^(?:[a-z]:[\\/]|\/|~[\\/])/i;

  function decode(text) {
    try { return decodeURIComponent(text); } catch { return text; }
  }

  /**
   * A link's address as `{ reference, anchor?, line?, column?, endLine? }`, or
   * null for one with a scheme. The fragment is split off before decoding, so an
   * encoded `#` stays part of the name.
   */
  function parseLink(href) {
    if (typeof href !== 'string' || !href || SCHEME.test(href)) return null;
    const at = href.indexOf('#');
    const reference = decode(at < 0 ? href : href.slice(0, at));
    const fragment = at < 0 ? '' : href.slice(at + 1);
    if (!fragment) return { reference };
    const lines = reference && /^L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(fragment);
    if (!lines || !Number(lines[1])) return { reference, anchor: decode(fragment) };
    const line = Number(lines[1]);
    const endLine = Number(lines[3] || 0);
    return { reference, line, column: Number(lines[2] || 1), ...(endLine >= line ? { endLine } : {}) };
  }

  const slugOf = text => String(text).trim().toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');

  // GitHub's heading slugs, kept in data: an `id` made from a document could take
  // over one of the app's own (a heading "Terminals" and #terminals).
  function markHeadings(container) {
    const used = new Set();
    for (const heading of container.querySelectorAll(HEADINGS)) {
      const base = slugOf(heading.textContent);
      let slug = base;
      for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`;
      used.add(slug);
      heading.dataset.anchor = slug;
    }
  }

  function scrollToAnchor(container, slug) {
    const wanted = decode(String(slug)).toLowerCase();
    const heading = [...container.querySelectorAll(HEADINGS)]
      .find(item => item.dataset.anchor?.toLowerCase() === wanted);
    // Only the document's own scroller moves: scrollIntoView also shifts the
    // clipped ancestors, which slides the whole window up.
    const scroller = heading?.closest('.markdown-preview, #jsonl-viewer-body');
    if (scroller) scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    return !!heading;
  }

  const askMain = (references, context) => root.api.resolveTerminalFiles(references, context);

  /** Show the relative images of a previewed file from where the file is. */
  async function localImages(container, context, ui = {}) {
    const resolve = ui.resolve || askMain;
    const wanted = [];
    for (const image of container.querySelectorAll('img[src]')) {
      const reference = parseLink(image.getAttribute('src'))?.reference.split('?')[0];
      if (!reference) continue;
      // Left in place it would load from the app's own folder.
      image.removeAttribute('src');
      wanted.push({ image, reference });
    }
    for (let i = 0; i < wanted.length; i += BATCH) {
      const batch = wanted.slice(i, i + BATCH);
      let answers;
      try { answers = await resolve(batch.map(item => item.reference), { ...context, mode: 'link' }); } catch { return; }
      batch.forEach(({ image }, n) => {
        // Null for a file on another computer: showing it would connect to that.
        const url = localImageUrl(answers?.[n]?.filePath);
        if (url) image.setAttribute('src', url);
        else image.classList.add('image-missing');
      });
    }
  }

  // The text of inline code, when all of it is one file reference.
  function wholeReference(text) {
    const [first, second] = links.findFileReferences(ABSOLUTE.test(text) ? `\`${text}\`` : text);
    return first && !second && first.reference === text ? text : null;
  }

  function inside(element, container, tags) {
    for (let node = element.parentNode; node && node !== container; node = node.parentNode) {
      if (tags.includes(node.tagName)) return true;
    }
    return false;
  }

  function collect(container) {
    const items = new Map();
    for (const element of container.querySelectorAll('a[href], code, [data-file-ref]')) {
      const marked = element.dataset.fileRef;
      if (marked !== undefined) {
        items.set(element, { element, reference: marked });
      } else if (element.tagName === 'A') {
        const link = parseLink(element.getAttribute('href'));
        if (link) {
          const { reference, anchor, ...location } = link;
          items.set(element, { element, reference, anchor, location, link: true });
        }
      } else if (!inside(element, container, ['PRE', 'A'])) {
        const reference = wholeReference(element.textContent);
        if (reference) items.set(element, { element, reference });
      }
    }
    return items;
  }

  /**
   * Make the file references of a rendered document open. Call `refresh()` after
   * its content is replaced, or `clear()` and then `add(part)` for each part of a
   * document that is written in pieces. Only what scrolls into view is looked up,
   * which is what bounds a long transcript.
   *
   * `getContext(element)` is the context main resolves against, `open(target,
   * element)` opens one file, `openFolder(target, element)` one folder, else the
   * system's file manager shows it. `anchorScope(element)` is what a `#heading` link
   * searches. `ui` stands in for the page and main in tests.
   */
  function attach(container, { getContext = () => ({}), open, openFolder, notice = () => {}, anchorScope = () => container, ui = {} }) {
    const resolve = ui.resolve || askMain;
    const choose = ui.chooseFile || chooseFile;
    const Observer = ui.IntersectionObserver || root.IntersectionObserver;
    const later = ui.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const texts = () => (node ? ui.textRefs : root.TextRefs); // text-refs.js, loaded after this file
    let items = new Map();
    let parts = new Map(); // what the document or a message is made of → how often it was looked through
    const answers = new Map(); // [context, reference] → answer, undefined when main could not be asked
    let generation = 0;

    // beside: the places that the text around a name says (text-refs.js).
    const contextOf = item => ({ ...getContext(item.element), ...item.beside, ...(item.link ? { mode: 'link' } : {}) });
    const ask = async (references, context) => {
      try { return await resolve(references, context) || undefined; } catch { return undefined; }
    };

    const unfinished = target => !!target?.partial && !target.choices?.length;

    function mark(item, target, isBetter = false) {
      if (item.better && !isBetter) return; // the text around it said more
      const { element, link } = item;
      if (target && (target.filePath || target.choices?.length)) {
        element.classList.add('file-ref');
        element.tabIndex = 0;
        element.setAttribute('role', 'link');
        element.title = links.formatTarget(target);
      } else if (link && target === null) {
        element.classList.add('file-ref-missing');
        element.title = 'No such file';
      }
    }

    // The names in the plain text of a part, each with the fullest reading that is there.
    function markPlaces(part, list, unfinishedNames) {
      // From the end: a link splits the text that the ones before it are in.
      for (const { text, beside, targets } of [...list].reverse()) {
        const isThere = ({ reference }) => {
          const target = targets.get(reference);
          return !!(target?.filePath || target?.choices?.length);
        };
        for (const place of links.chooseReadings(text.places, isThere).reverse()) {
          const element = texts().elementFor(text, place);
          if (!element) continue;
          const item = items.get(element) || { element };
          item.reference = place.reference;
          item.beside = beside;
          item.better = true;
          items.set(element, item);
          mark(item, targets.get(place.reference), true);
        }
      }
      // What the search did not get to is looked for again, as for a link.
      const looks = parts.get(part);
      if (!unfinishedNames || looks >= LOOK_AGAIN_MS.length) return;
      const current = generation;
      parts.set(part, looks + 1);
      later(() => { if (current === generation) observer.observe(part); }, LOOK_AGAIN_MS[looks]);
    }

    function onVisible(entries) {
      const groups = new Map();
      const seen = [];
      for (const entry of entries) {
        if (entry.isIntersecting && parts.has(entry.target)) seen.push(entry.target);
        const item = entry.isIntersecting && items.get(entry.target);
        if (!item) continue;
        observer.unobserve(entry.target);
        const context = contextOf(item);
        const key = JSON.stringify(context);
        if (!groups.has(key)) groups.set(key, { context, list: [] });
        groups.get(key).list.push(item);
      }
      const named = [];
      for (const part of seen) {
        if (!items.has(part)) observer.unobserve(part);
        const found = texts().findPlaces(part);
        if (!found.length) continue;
        const places = texts().placesBeside(part, found);
        named.push({ part, texts: found.map((text, n) => {
          const beside = groups.size < MOST_GROUPS ? places[n] : {};
          const context = contextOf({ element: part, beside });
          const key = JSON.stringify(context);
          if (!groups.has(key)) groups.set(key, { context, list: [] });
          return { text, beside, key, references: [...new Set(text.places.map(place => place.reference))] };
        }) });
      }
      const current = generation;
      for (const [key, { context, list }] of groups) {
        const keyOf = reference => JSON.stringify([key, reference]);
        const wanted = [...list.map(item => item.reference), ...named.flatMap(one => one.texts).filter(one => one.key === key).flatMap(one => one.references)];
        const fresh = [...new Set(wanted)].filter(reference => !answers.has(keyOf(reference)));
        for (let i = 0; i < fresh.length; i += BATCH) {
          const batch = fresh.slice(i, i + BATCH);
          const reply = ask(batch, context);
          batch.forEach((reference, n) => answers.set(keyOf(reference), reply.then(all => all && (all[n] || null))));
        }
        for (const item of list) {
          const key = keyOf(item.reference);
          const answer = answers.get(key);
          answer.then(target => {
            if (current !== generation) return;
            if (!unfinished(target)) return mark(item, target);
            item.looks = (item.looks || 0) + 1;
            if (item.looks > LOOK_AGAIN_MS.length) return;
            later(() => {
              if (current !== generation) return;
              if (answers.get(key) === answer) answers.delete(key);
              observer.observe(item.element);
            }, LOOK_AGAIN_MS[item.looks - 1]);
          });
        }
      }
      for (const { part, texts: list } of named) {
        let isUnfinished = false;
        Promise.all(list.map(async one => {
          one.targets = new Map();
          await Promise.all(one.references.map(async reference => {
            const key = JSON.stringify([one.key, reference]);
            const asked = answers.get(key);
            const target = await asked;
            one.targets.set(reference, target);
            if (current !== generation || !unfinished(target)) return;
            isUnfinished = true;
            if (answers.get(key) === asked) answers.delete(key);
          }));
        })).then(() => { if (current === generation) markPlaces(part, list, isUnfinished); });
      }
    }
    const observer = new Observer(onVisible);

    const itemAt = node => {
      for (; node && node !== container; node = node.parentNode) {
        if (items.has(node)) return items.get(node);
      }
      return null;
    };

    // Ctrl, Shift and middle click come here too: left alone they would leave the page.
    async function follow(event) {
      const item = itemAt(event.target);
      if (!item || (!item.link && !item.element.classList.contains('file-ref'))) return;
      // A drag that selects text ends in a click.
      const selection = event.type === 'click' && (ui.getSelection ? ui.getSelection() : root.getSelection?.());
      if (selection && String(selection) && item.element.contains(selection.anchorNode)) return;
      event.preventDefault();
      const { element, reference, anchor, location } = item;
      if (!reference) { scrollToAnchor(anchorScope(element), anchor); return; }

      // Asked again: the file may be gone, or no longer the only one of its name.
      const current = generation;
      const reply = await ask([reference], contextOf(item));
      if (current !== generation || !element.isConnected) return;
      if (!reply) { notice(`Not looked for, try again: ${reference}`); return; }
      const target = reply[0];
      if (unfinished(target)) { notice(`The search stopped early and did not find: ${reference}`); return; }
      if (!target?.filePath && !target?.choices?.length) { notice(`No longer there: ${reference}`); return; }
      const go = ({ label: _label, ...picked }) => {
        if (!picked.directory) return open({ ...picked, ...location, ...(anchor ? { anchor } : {}) }, element);
        return openFolder ? openFolder(picked, element) : root.FileMenu.openFolder(picked.filePath);
      };
      if (target.choices) choose(event, target, go);
      else go(target);
    }

    const handlers = {
      click: follow,
      auxclick: event => (event.button === 1 ? follow(event) : undefined),
      keydown: event => (event.key === 'Enter' ? follow(event) : undefined),
      // Its text is new, and what was laid around the names is gone.
      'code-colored': event => {
        for (let at = event.target; at && at !== container; at = at.parentNode) if (parts.has(at)) observer.observe(at);
      },
    };
    for (const [type, handler] of Object.entries(handlers)) container.addEventListener(type, handler);

    function clear() {
      generation++;
      observer.disconnect();
      answers.clear();
      items = new Map();
      parts = new Map();
    }

    function add(part) {
      for (const [element, item] of collect(part)) {
        items.set(element, item);
        if (item.reference) observer.observe(element);
      }
      if (!texts()) return;
      for (const child of [...part.children]) {
        if (!texts().mayName(child)) continue;
        parts.set(child, 0);
        observer.observe(child);
      }
    }

    return {
      add,
      clear,
      refresh() {
        clear();
        add(container);
      },
      dispose() {
        clear();
        for (const [type, handler] of Object.entries(handlers)) container.removeEventListener(type, handler);
      },
    };
  }

  const api = { chooseFile, attach, parseLink, markHeadings, scrollToAnchor, localImages };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileRefs = api;
})(typeof window !== 'undefined' ? window : globalThis);
