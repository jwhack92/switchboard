// look-change.js: what does not follow colors.css by itself when the look of the
// app changes while it runs (Settings, or the system; app-look.js in main). The
// terminals and the diagrams have their colors inside. Nothing here runs until
// the look changes.
(function () {
  'use strict';

  let turn = 0;

  /**
   * Gives the terminals the colors of a theme. Without WebGL (webgl-pool.js) each one draws itself anew and
   * measures its letters, and one that is hidden finds no width, so it measures every cell: that held a window
   * up for ten seconds. So a hidden one gets them when it is shown, the one on screen now, and
   * the others on screen, in the grid, one after the other with room for a key in between.
   * list(): the terminals that are open, asked again each time; first: the one on screen.
   * whenShown(elements, run): run(element) once for each of them, when it is on screen. Answers what ends that.
   */
  function recolorTerminals(list, theme, first = null, { later = (run) => setTimeout(run, 0), whenShown = onceShown } = {}) {
    const mine = ++turn; // a newer theme takes the place of one that is still on its way
    forget();
    const contrast = theme.contrast || 1;
    const dress = ({ terminal, linkColors }) => {
      if (terminal.options.theme !== theme) terminal.options.theme = theme;
      if (terminal.options.minimumContrastRatio !== contrast) terminal.options.minimumContrastRatio = contrast;
      linkColors?.look();
    };
    const due = [], hidden = [];
    for (const one of list()) {
      one.element.style.backgroundColor = theme.background;
      if (one.element.getClientRects().length) due.push(one); else hidden.push(one.element);
    }
    // By its element, and looked up when it is shown: held here, one that closes would stay in memory.
    forget = whenShown(hidden, (element) => { const one = list().find((other) => other.element === element); if (one) dress(one); });
    due.sort((a, b) => (b === first) - (a === first));
    const next = () => {
      if (mine !== turn) due.length = 0;
      const one = due.shift();
      if (!one) return;
      if (list().includes(one)) dress(one); // else it has closed meanwhile
      if (due.length) later(next);
    };
    next();
  }

  let forget = () => {}; // the hidden terminals of the last change

  function onceShown(elements, run) {
    if (!elements.length) return () => {};
    const observer = new IntersectionObserver((records) => {
      for (const { target, isIntersecting } of records) if (isIntersecting) { observer.unobserve(target); run(target); }
    });
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { recolorTerminals };
  if (typeof window === 'undefined') return;
  window.recolorTerminals = recolorTerminals;

  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    window._applyTerminalTheme(currentThemeName);
    window.redrawDiagrams(document);
  });
})();
