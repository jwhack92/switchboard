// away-answer.js: the whole last answer of a session, inside its block of "Since you were
// away" (while-away.js). The block has the first three lines of it. For the rest one went to
// the session, scrolled up to where the answer began, and came back for the next one.
//
// The button stands over the text, so that it stays under the pointer when the text grows.
// The answer is read when it is asked for, and shown as the message history shows it.
//
// It is text from anywhere: only markdown-sanitize.js makes HTML of it.
//
// Reads when called: makeEl (utils.js), needEditor (editor-load.js), renderJsonlText
// (jsonl-viewer.js), decorateRendered (viewer-toolbar.js), renderDiagrams (markdown-diagrams.js).

(function () {
  'use strict';

  /** A link to a page stays one. A file has no place here to open in, so its name is only text. */
  function unlinkFiles(box) {
    for (const link of box.querySelectorAll('a[href]')) {
      if (/^(?:https?|mailto):/i.test(link.getAttribute('href'))) continue;
      link.replaceWith(...link.childNodes);
    }
  }

  async function fill(box, answer) {
    await needEditor();    // it brings what reads Markdown; without it the text is shown plainly
    box.innerHTML = renderJsonlText(answer.text);
    unlinkFiles(box);
    window.renderDiagrams?.(box, { fixedHeight: true });
    window.decorateRendered?.(box);
    if (answer.isCut) box.append(makeEl('p', 'wa-cut', 'The answer goes on. All of it is in the message history.'));
  }

  const SLIDES_MS = 400;

  /**
   *   short     the element with the first lines, which the whole answer takes the place of
   *   read()    main's answer: { text, isCut }, { error } or null
   *   opened()  the user has the answer that was read last whole in front of them
   * Answers { button, whole, offer }.
   */
  function create({ short, read, opened }) {
    const button = makeEl('button', 'wa-more', 'Whole answer');
    const whole = makeEl('div', 'jsonl-text wa-whole');
    button.hidden = whole.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    let asked = 0;
    let next = null;    // what is offered once an answer that is open is closed

    function show(isWhole) {
      whole.hidden = !isWhole;
      short.hidden = isWhole;
      button.textContent = isWhole ? 'Less' : 'Whole answer';
      button.setAttribute('aria-expanded', String(isWhole));
    }

    button.addEventListener('click', async () => {
      const mine = ++asked;    // a second press takes back one that is still read
      if (button.hasAttribute('aria-busy')) { button.removeAttribute('aria-busy'); return; }
      if (!whole.hidden) {
        show(false);
        const intoView = () => { if (document.activeElement === button) button.scrollIntoView({ block: 'nearest' }); };
        button.scrollIntoView({ block: 'nearest' });    // with the keyboard one can be far below it
        // A Page Down from just before still slides on, past the button.
        document.addEventListener('scrollend', intoView, { capture: true, signal: AbortSignal.timeout(SLIDES_MS) });
        if (next) offer(...next);
        return;
      }
      if (!whole.hasChildNodes()) {
        button.setAttribute('aria-busy', 'true');
        const answer = await read().catch((err) => ({ error: err.message }));
        if (mine !== asked) return;
        const isThere = !!answer?.text;
        if (isThere) await fill(whole, answer);
        if (mine !== asked) { whole.replaceChildren(); return; }
        button.removeAttribute('aria-busy');
        if (!isThere) {
          short.textContent = `The answer cannot be read${answer?.error ? `: ${answer.error}` : ' any more: open the session.'}`;
          return;
        }
      }
      show(true);
      opened();
    });

    /** Other first lines stand there now: is there more, and of which session. An answer that is being read stays until "Less". */
    function offer(isMore, name) {
      if (!whole.hidden) { next = [isMore, name]; return; }
      next = null;
      asked++;
      button.removeAttribute('aria-busy');
      whole.replaceChildren();
      button.hidden = !isMore;
      button.setAttribute('aria-description', name);
    }

    return { button, whole, offer };
  }

  window.AwayAnswer = { create };
})();
