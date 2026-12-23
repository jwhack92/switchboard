// The buttons of the status bar that can wait (#bar-can-wait, bar-notices.css) go to a line that is
// not shown when they have no room. The style sheet does that alone. Here they are only marked, so that
// Tab and a screen reader do not find what nobody sees. The browser tells when one comes or goes:
// nothing is measured. After session-memory.js, which puts the memory in.
(function () {
  const box = document.getElementById('bar-can-wait');
  const gone = new Set();
  // The one with the keyboard keeps it until it leaves: hidden, it would leave the window without one.
  const mark = (el) => el.classList.toggle('no-room', gone.has(el) && el !== document.activeElement);
  const watch = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio } of entries) {
      if (intersectionRatio < 0.5) gone.add(target); else gone.delete(target);
      mark(target);
    }
  }, { root: box, threshold: 0.5 });
  for (const el of box.children) watch.observe(el);
  box.addEventListener('focusout', (e) => mark(e.target));
})();
