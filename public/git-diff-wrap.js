// git-diff-wrap.js: the long lines of a diff in the Changes view: wrapped, or on
// one line each and moved sideways together.
//
//   gitWraps(), setGitWraps(on)     the choice, remembered
//   gitDiffColumns(model)           the width of the longest line, in letters
//   gitSideScroll(body, columns)    the scrollbar for a file's body
//   gitSideShow(body, row)          moves the lines so that the changed words of a row are seen
//
// Only what is near the screen has rows, so the body cannot tell how wide it is:
// the bar gets its width from the text. It stays at the bottom of the screen,
// the end of a long file can be far away. The numbers of the lines stay in place,
// and side by side both halves move: the rows take --gd-x (git-changes.css).

const GIT_WRAP_KEY = 'gitDiffWrap'; // 'off', or not there
const GIT_TAB = 4;                  // tab-size in git-changes.css
const GIT_MOST_COLUMNS = 5100;      // git-changes-view.js shows 5,000 letters of a line, and how many more there are
const GIT_ASIDE_COLUMNS = 40;       // "no line end at the end of the file"

const gitWraps = () => localStorage.getItem(GIT_WRAP_KEY) !== 'off';
function setGitWraps(on) {
  if (on) localStorage.removeItem(GIT_WRAP_KEY);
  else localStorage.setItem(GIT_WRAP_KEY, 'off');
}

// Letters that take two columns: Chinese, Japanese, Korean, full width, most emoji.
const GIT_WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g;

function gitDiffColumns(model) {
  if (model.columns !== undefined) return model.columns;
  let most = 0;
  for (const { lines } of model.hunks) {
    for (const { text, noEnd, cr, mate } of lines) {
      const aside = noEnd || (mate && mate.cr !== cr) ? GIT_ASIDE_COLUMNS : 0;
      if (text.length * GIT_TAB + aside <= most) continue; // even if it were all tabs
      const start = text.slice(0, GIT_MOST_COLUMNS);
      most = Math.max(most, start.length + aside + (start.split('\t').length - 1) * (GIT_TAB - 1) + (start.match(GIT_WIDE)?.length || 0));
    }
  }
  return model.columns = Math.min(most, GIT_MOST_COLUMNS);
}

function gitSideScroll(body, columns) {
  body.style.setProperty('--gd-columns', columns);
  body.style.setProperty('--gd-x', '0px');
  const bar = document.createElement('div');
  bar.className = 'gd-hscroll';
  bar.tabIndex = 0;
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Move long lines sideways, with Left and Right');
  bar.append(document.createElement('div'));
  bar.addEventListener('scroll', () => body.style.setProperty('--gd-x', `${bar.scrollLeft}px`), { passive: true });
  // One for the body, whichever bar it has.
  if (!body._sideways) {
    body.addEventListener('wheel', (e) => {
      const now = body._sideways;
      if (!now?.isConnected || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const before = now.scrollLeft;
      now.scrollLeft += e.deltaMode ? e.deltaX * 18 : e.deltaX;
      if (now.scrollLeft !== before) e.preventDefault();
    }, { passive: false });
  }
  body._sideways = bar;
  return bar;
}

function gitSideShow(body, row) {
  const bar = body._sideways;
  if (!bar?.isConnected || !row) return;
  const word = row.querySelector('.gd-word');
  if (!word) { bar.scrollLeft = 0; return; }
  const code = word.closest('.gd-code');
  const text = code.getBoundingClientRect();
  const room = code.parentElement.getBoundingClientRect().right - text.left - bar.scrollLeft;
  const [from, to] = [word.getBoundingClientRect().left - text.left, word.getBoundingClientRect().right - text.left];
  bar.scrollLeft = to < room ? 0 : from - room / 3;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { gitDiffColumns };
