// look-change.js: what does not follow colors.css by itself when the look of the
// app changes while it runs (Settings, or the system; app-look.js in main). The
// terminals and the diagrams have their colors inside. Nothing here runs until
// the look changes.
(function () {
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    window._applyTerminalTheme(currentThemeName);
    window.redrawDiagrams(document);
  });
})();
