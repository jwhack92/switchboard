// agents-overview.js: the overview of a workflow on the Agents page (agents-page.js),
// in place of a conversation: what it is for, how it goes, a line for each phase, and its
// result, error and log once it ended.
//
// It only shows what it is given. It is painted again while the workflow runs, and
// writes only what is different then: the page stays where it is scrolled to, and
// selected text stays selected. All texts come from scripts, transcripts and answers of
// agents: they are only ever set as text.
//
// Depends on globals: makeEl (utils.js), copyText (copy-text.js).
(function () {
  'use strict';

  if (typeof document === 'undefined') return;
  /** Of a text that is not opened: more than fits, and little enough to be laid out at once. */
  const FIRST_CHARS = 20000;
  const COPIED_MS = 2000;

  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const hide = (el, yes) => { if (el.hidden !== yes) el.hidden = yes; };
  const set = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };

  /** onPhase(id, byKey): a phase was pressed; id is that of its heading in the list. */
  function create({ onPhase }) {
    const el = makeEl('section', 'ag-overview');
    el.id = 'agents-overview';
    el.tabIndex = 0;    // it scrolls
    el.hidden = true;
    set(el, 'role', 'region');
    set(el, 'aria-label', 'Overview of the workflow');

    const name = makeEl('h2', 'ago-name');
    const state = makeEl('p', 'ago-state'), mark = makeEl('span', 'ag-mark'), words = makeEl('span', 'ag-state');
    set(mark, 'aria-hidden', 'true');
    state.append(mark, words);
    const about = makeEl('p', 'ago-about');
    const numbers = makeEl('p', 'ago-numbers');
    const phases = makeEl('div', 'ago-part'), phaseList = makeEl('ul', 'ago-phases');
    phases.append(makeEl('h3', 'ago-label', 'Phases'), phaseList);
    const [error, result, log] = [['Error', false], ['Result', true], ['Log', false]].map(([label, canCopy]) => textPart(label, canCopy));
    el.append(name, state, about, numbers, phases, error.el, result.el, log.el);

    let rows = [];

    /** A text under a heading, cut to a part of the height until it is opened. */
    function textPart(label, canCopy) {
      const part = makeEl('div', `ago-part is-${label.toLowerCase()}`);
      const head = makeEl('div', 'ago-head'), box = makeEl('div', 'ago-text');
      head.append(makeEl('h3', 'ago-label', label));
      let text = '', isOpen = false, copied = 0;
      if (canCopy) {
        const copy = makeEl('button', 'ag-btn', 'Copy');
        set(copy, 'aria-label', `Copy the ${label.toLowerCase()}`);
        copy.addEventListener('click', async () => {
          if (!await copyText(text)) return;
          const tell = (word, name) => { say(copy, word); set(copy, 'aria-label', name); };
          tell('Copied', 'Copied');
          clearTimeout(copied);
          copied = setTimeout(() => tell('Copy', `Copy the ${label.toLowerCase()}`), COPIED_MS);
        });
        head.append(copy);
      }
      const more = makeEl('button', 'ag-btn ago-more', 'Show all');
      more.hidden = true;
      more.addEventListener('click', () => { isOpen = !isOpen; write(); });
      part.append(head, box, more);
      function write() {
        say(box, isOpen ? text : text.slice(0, FIRST_CHARS));
        box.classList.toggle('is-open', isOpen);
        say(more, isOpen ? 'Show less' : 'Show all');
        set(more, 'aria-expanded', String(isOpen));
        measure();
      }
      /** The button is there only when it would show more. */
      function measure() { hide(more, !text || !(isOpen || text.length > FIRST_CHARS || box.scrollHeight > box.clientHeight + 1)); }
      return {
        el: part, measure,
        paint(next) {
          hide(part, !next);
          if (next !== text) { text = next; write(); }
        },
        close() { isOpen = false; text = ''; say(box, ''); hide(more, true); },
      };
    }

    function makePhase() {
      const row = makeEl('li', 'ago-phase');
      const open = makeEl('button', 'ago-phase-name'), bar = makeEl('span', 'ago-bar'), fill = makeEl('span', 'ago-fill');
      const done = makeEl('span', 'ago-done'), count = makeEl('span', ''), failed = makeEl('span', 'ago-failed'), detail = makeEl('p', 'ago-detail');
      bar.append(fill);
      done.append(count, failed);
      row.append(open, bar, done, detail);
      const one = { el: row, open, bar, fill, count, failed, detail, id: '' };
      open.addEventListener('click', (e) => onPhase(one.id, e.detail === 0));
      return one;
    }

    function paintPhase(one, phase, isOver) {
      const title = phase.name || 'Other agents';
      one.id = phase.id;
      say(one.open, title);
      if (one.open.disabled !== !phase.started) one.open.disabled = !phase.started;    // there is nothing in the list to go to
      const says = !phase.started ? (!phase.isNoted ? '' : isOver ? 'no agents' : 'not started') : isOver ? `${phase.done}/${phase.started}` : [phase.done && `${phase.done} done`, phase.running && `${phase.running} running`].filter(Boolean).join(' \u00b7 ') || 'none done';
      say(one.count, says);
      hide(one.bar, !isOver || (!phase.started && !phase.isNoted));    // before that nobody knows how many there will be
      say(one.failed, phase.failed ? ` \u00b7 ${phase.failed} failed` : '');
      say(one.detail, phase.detail);
      hide(one.detail, !phase.detail);
      for (const [key, value] of [['role', 'progressbar'], ['aria-label', title], ['aria-valuemin', '0'], ['aria-valuemax', String(Math.max(1, phase.started))], ['aria-valuenow', String(phase.done)],
        ['aria-valuetext', phase.started ? `${phase.done} of ${phase.started} agents done` : says]]) set(one.bar, key, value);
      const width = `${phase.started ? Math.floor(100 * phase.done / phase.started) : 0}%`;
      if (one.fill.style.width !== width) one.fill.style.width = width;
    }

    /** { name, note } while nothing else is known, or all of it: { name, state, mark, words, about, numbers, phases, isOver, error, result, log }. What is '' or empty has no line. */
    function paint({ name: title, note = '', state: is = '', mark: sign = '', words: said = '', about: text = '', numbers: line = '', phases: list = [], isOver = false, error: fault = '', result: answer = '', log: logged = '' }) {
      say(name, title);
      hide(name, !title);
      if (state.dataset.state !== is) state.dataset.state = is;
      say(mark, sign);
      say(words, said);
      hide(state, !said);
      say(about, note || text);
      hide(about, !(note || text));
      say(numbers, line);
      hide(numbers, !line);
      hide(phases, !list.length);
      if (rows.length > list.length) { rows = rows.slice(0, list.length); phaseList.replaceChildren(...rows.map((row) => row.el)); }
      while (rows.length < list.length) { rows.push(makePhase()); phaseList.append(rows.at(-1).el); }
      phases.classList.toggle('no-bars', !isOver);
      list.forEach((phase, i) => paintPhase(rows[i], phase, isOver));
      error.paint(fault);
      result.paint(answer);
      log.paint(logged);
    }

    // Another width, or it can be seen now: the texts take more or fewer lines.
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { for (const part of [error, result, log]) part.measure(); }).observe(el);

    return {
      el, paint,
      /** For another workflow: from its top, and nothing opened. */
      reset() { for (const part of [error, result, log]) part.close(); el.scrollTop = 0; },
    };
  }

  window.AgentsOverview = { create };
})();
