// typed-kept.js: a field that opens with a text from before says so (typed-drafts.js), until the
// first key in it. And an Enter that comes with the field, the second of two quick ones or one
// that was meant for what was there before, sends nothing that nobody has read.
(function (root) {
  'use strict';

  const GUARD_MS = 500; // from when the field came, or got the keyboard
  const lines = new WeakMap(); // field → what takes its line away
  let count = 0;

  const clear = (field) => lines.get(field)?.();

  /**
   * Call it once the text stands in the field, and when it was emptied by something else than a key.
   * verb: what would be done with it. isChanged: what is saved is another text than when this was typed.
   * says: another line than that, for a text that nobody typed here.
   * after: what the line stands below, when that is not the field.
   */
  function mark(field, { verb = 'send', isChanged = false, says = '', after = field } = {}) {
    clear(field);
    if (!field.value.trim()) return;
    const line = document.createElement('div');
    line.className = 'typed-kept';
    line.id = `typed-kept-${++count}`;
    line.textContent = says || (isChanged ? 'You typed this before and did not save it. What is saved has changed since: Save replaces it.'
      : `You typed this before and did not ${verb} it.`);
    after.after(line);
    const described = field.getAttribute('aria-describedby');
    field.setAttribute('aria-describedby', [described, line.id].filter(Boolean).join(' '));
    let since = performance.now();
    const onFocus = () => { since = performance.now(); };
    const onKey = (e) => {
      if (e.key !== 'Enter' || performance.now() - since > GUARD_MS) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const end = () => {
      lines.delete(field);
      line.remove();
      if (described) field.setAttribute('aria-describedby', described); else field.removeAttribute('aria-describedby');
      field.removeEventListener('focus', onFocus);
      field.removeEventListener('keydown', onKey, true);
      field.removeEventListener('input', end);
    };
    lines.set(field, end);
    field.addEventListener('focus', onFocus);
    field.addEventListener('keydown', onKey, true);
    field.addEventListener('input', end);
  }

  root.KeptText = { mark, clear };
})(window);
