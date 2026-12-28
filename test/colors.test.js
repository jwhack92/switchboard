'use strict';
// public/colors.css has every color of the pages, for both looks. One that is
// written out elsewhere stays as it is when the look changes, and nobody sees
// that in the dark look.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dark } = require('../test-support/colors');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8');
const names = fs.readdirSync(PUBLIC).filter((name) => /\.(css|js)$/.test(name) && !name.endsWith('-bundle.js'));
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (all) => all.replace(/[^\n]/g, ' '));

test('no style sheet but colors.css writes a color out', () => {
  const found = [];
  for (const name of names.filter((one) => one.endsWith('.css') && one !== 'colors.css')) {
    const css = withoutComments(read(name));
    for (const block of css.matchAll(/\{([^{}]*)\}/g)) {
      // A picture in the sheet cannot use a variable, and a mask has no color.
      const plain = block[1].replace(/url\("[^"]*"\)|mask-image:[^;]*/g, (all) => ' '.repeat(all.length));
      for (const color of plain.matchAll(/(?:rgb|hsl)a?\(\s*\d[^)]*\)|#[\da-f]{3,8}\b/gi)) {
        found.push(`${name}:${css.slice(0, block.index + 1 + color.index).split('\n').length} ${color[0]}`);
      }
    }
  }
  assert.deepEqual(found, [], 'take a variable of colors.css that says the same, or add one there with a value for each look');
});

test('every color that is asked for is there', () => {
  const missing = new Set();
  for (const name of names) for (const [, asked] of read(name).matchAll(/var\((--c-[\w-]*\w)\)/g)) if (!(asked in dark)) missing.add(`${name}: ${asked}`);
  const editor = read('editor-colors-setup.js');
  for (const [, part] of editor.matchAll(/color\('([\w-]+)'\)/g)) if (!(`--c-code-${part}` in dark)) missing.add(`the editor: ${part}`);
  assert.deepEqual([...missing], []);
});

test('colors.css comes before the sheets that use it', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('href="colors.css"') > 0 && html.indexOf('href="colors.css"') < html.indexOf('href="style.css"'));
});

// ── The light look ──────────────────────────────────────────────────

const { light } = require('../test-support/colors');
const channels = (color) => (color.startsWith('#') ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) : color.split(' ').map(Number));
const brightness = (color) => channels(color).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [high, low] = [brightness(a), brightness(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
function hue(color) {
  const [r, g, b] = channels(color), max = Math.max(r, g, b), spread = max - Math.min(r, g, b);
  return 60 * (max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4);
}

test('every color has a value for the light look', () => {
  assert.deepEqual(Object.keys(dark).filter((name) => !(name in light)), []);
  assert.deepEqual(Object.keys(light).filter((name) => !(name in dark)), []);
});

test('text in light can be read on the ground and on a raised part', () => {
  const text = Object.entries(light).filter(([name]) => /^--c-(text|quiet|accent|busy|waiting|failed|running|added|removed|violet|teal|brand)-\d/.test(name));
  assert.ok(text.length > 200);
  // Under 57 are what is switched off, and signs. The eight of the chart are bars, with a table beside them.
  const chart = [...read('style.css').matchAll(/--tok-s\d: var\((--c-[\w-]+)\)/g)].map((match) => match[1]);
  const weak = text.filter(([name]) => !/^--c-quiet-[45]\d/.test(name) && !chart.includes(name) && !/^--c-(added|removed)-[23]\d$/.test(name))
    .filter(([, color]) => contrast(color, light['--c-raised-21']) < 4.5 || contrast(color, light['--c-ground']) < 4.5);
  assert.deepEqual(weak, []);
  const code = ['text', 'keyword', 'type', 'string', 'function', 'constant', 'comment', 'invalid'].filter((part) => contrast(light[`--c-code-${part}`], light['--c-code-ground']) < 4.5);
  assert.deepEqual(code, []);
});

/** The grounds of a changed line and of a changed word in it, in a diff in light. */
function diffGrounds(row, kind) {
  const over = (tint, alpha, ground) => tint.map((v, i) => v * alpha + ground[i] * (1 - alpha)).join(' ');
  const alphaOf = (rule) => Number(new RegExp(`${rule} \\{ background: rgb\\([^/]+/ ([\\d.]+)`).exec(read('git-changes.css'))[1]);
  const line = over(channels(light[`--c-${kind}-tint`]), alphaOf(`\\.gd-half\\.${row}`), channels(light['--c-raised-21']));
  return { line, word: over(channels(light[`--c-${kind}-tint2`]), alphaOf(`\\.${row} > \\.gd-code \\.gd-word`), channels(line)) };
}

test('code can be read in light on what marks it: a changed word of a diff, the selection, a match', () => {
  const css = read('git-changes.css');
  const tokens = [...new Set([...css.matchAll(/\.tok-[^{]*\{ color: var\((--c-[\w-]+)\)/g)].map((match) => match[1]))];
  assert.ok(tokens.length > 5);
  const weak = [];
  for (const [row, kind] of [['add', 'added'], ['del', 'removed']]) {
    const { word } = diffGrounds(row, kind);
    for (const name of tokens) if (contrast(light[name], word) < 4.5) weak.push(`${name} on a word that was ${kind}`);
  }
  for (const part of ['text', 'keyword', 'type', 'string', 'function', 'constant', 'comment']) {
    for (const mark of ['selection', 'find']) if (contrast(light[`--c-code-${part}`], light[`--c-code-${mark}`]) < 4.5) weak.push(`${part} on ${mark}`);
  }
  assert.deepEqual(weak, []);
});

test('a changed word of a diff can be told from its line in light: by the line under it', () => {
  for (const [row, kind] of [['add', 'added'], ['del', 'removed']]) {
    // The ground of the word is light, for the code on it: no more than 1.2 to 1 to its line.
    const under = new RegExp(`\\.${row} > \\.gd-code \\.gd-word \\{[^}]*box-shadow: inset 0 -[1-9]\\d*px 0 var\\((--c-[\\w-]+)\\)`).exec(read('git-changes.css'))?.[1];
    assert.ok(under, `a line under a word that was ${kind}`);
    for (const [name, ground] of Object.entries(diffGrounds(row, kind))) assert.ok(contrast(light[under], ground) >= 3, `${under} on the ${name}`);
  }
});

test('the time of a message can be read on the ground of a question, in both looks', () => {
  const css = read('style.css');
  const rule = (selector) => css.slice(css.indexOf(`\n${selector} {`)).split('}')[0];
  const alpha = (text) => Number(/(?:opacity:|\/) ([\d.]+)/.exec(text)[1]);
  const over = (color, k, ground) => channels(color).map((v, i) => v * k + channels(ground)[i] * (1 - k)).join(' ');
  for (const look of [dark, light]) {
    const ground = over(look['--c-veil'], alpha(rule('.jsonl-user')), look['--c-ground']);
    const time = look[/var\((--c-[\w-]+)\)/.exec(rule('.jsonl-ts'))[1]];
    assert.ok(contrast(over(time, alpha(rule('.jsonl-ts-msg')), ground), ground) >= 4.5);
  }
});

test('the dots of the states can be seen in light, told apart, and keep their hue', () => {
  const dots = ['--c-running-fill-75', '--c-busy-fill-77', '--c-waiting-fill-77', '--c-failed-fill-69'];
  for (const name of dots) {
    assert.ok(contrast(light[name], light['--c-ground']) >= 3, name);
    const apart = Math.abs(hue(light[name]) - hue(dark[name]));
    assert.ok(Math.min(apart, 360 - apart) < 20, `${name}: ${hue(dark[name])} and ${hue(light[name])}`);
  }
  const hues = dots.map((name) => hue(light[name])).sort((a, b) => a - b);
  hues.forEach((one, i) => assert.ok(((hues[(i + 1) % hues.length] - one + 360) % 360) > 25, `hues ${hues}`));
});

test('the light terminal: each of its colors can be read, and plain text that a program dims', () => {
  const theme = require('node:vm').runInNewContext(`${read('terminal-themes.js')}\nTERMINAL_THEMES.switchboardLight`);
  for (const name of ['foreground', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) {
    assert.ok(contrast(theme[name], theme.background) >= 4.5, name);
    const bright = `bright${name[0].toUpperCase()}${name.slice(1)}`;
    if (theme[bright]) assert.ok(contrast(theme[bright], theme.background) >= 4.5, bright);
  }
  // xterm draws dim text at half its strength (DIM_OPACITY), and leaves it out of the contrast it sees to.
  const half = channels(theme.foreground).map((v, i) => (v + channels(theme.background)[i]) / 2).join(' ');
  assert.ok(contrast(half, theme.background) >= 3.9);
});

test('the name of a project can be read on its band, and its bar and square can be seen, in both looks', () => {
  const on = (look, color, ground) => contrast(look[color], look[ground]);
  for (const look of [dark, light]) for (let n = 1; n <= 8; n++) {
    assert.ok(on(look, '--c-cards-text', `--c-project-band-${n}`) >= 4.5, `band ${n}`);
    assert.ok(on(look, `--c-project-${n}`, '--c-cards-inset') >= 3, `bar ${n}`);
    assert.ok(on(look, `--c-project-${n}`, '--c-raised-24d') >= 3, `square ${n}`);
  }
  for (const look of [dark, light]) for (const text of ['--c-text-100', '--c-text-89c', '--c-text-84', '--c-quiet-78c', '--c-quiet-72c']) {
    for (const ground of ['--c-cards-card', '--c-cards-inset']) assert.ok(on(look, text, ground) >= 4.5, `${text} on ${ground}: ${on(look, text, ground)}`);
  }
});

test('a color that was chosen for a project can be read under its name and seen as its mark, whichever it is', () => {
  const css = withoutComments(read('active-top.css'));
  assert.match(css, /\[data-hue="own"\] \{ --project: var\(--project-own\); --band: oklch\(from var\(--project-own\) var\(--c-band-light\) min\(c, 0\.13\) h\); \}/);
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const times = (rows, v) => rows.map((row) => row.reduce((sum, part, i) => sum + part * v[i], 0));
  const labOf = (color) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]],
    times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], channels(color).map((v) => linear(v / 255))).map(Math.cbrt));
  const rgbOf = (lab) => times([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.707614701]],
    times([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]], lab).map((v) => v ** 3));
  // What a screen cannot show is brought nearer to gray, as the browser does it.
  const shown = ([l, a, b]) => {
    for (let part = 1; part >= 0; part -= 0.02) { const rgb = rgbOf([l, a * part, b * part]); if (rgb.every((v) => v > -0.001 && v < 1.001)) return rgb.map((v) => Math.min(1, Math.max(0, v))); }
    return rgbOf([l, 0, 0]);
  };
  const light1 = (rgb) => rgb.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const between = (a, b) => { const [high, low] = [a, b].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
  const of = (look, name) => light1(channels(look[name]).map((v) => linear(v / 255)));
  const own = ['00', '55', 'aa', 'ff'].flatMap((r, _i, all) => all.flatMap((g) => all.map((b) => `#${r}${g}${b}`)));
  const weak = [];
  for (const [name, look] of Object.entries({ dark, light })) {
    const least = Number(look['--c-pin-darkest']), most = Number(look['--c-pin-lightest']);
    const band = (l) => (name === 'dark' ? 0.33 + (l - 0.55) * 0.4 : Math.min(l, 0.53));
    assert.equal(look['--c-band-light'], name === 'dark' ? 'calc(0.33 + (l - 0.55) * 0.4)' : 'min(l, 0.53)');
    const sixteen = Object.keys(look).filter((key) => /^--c-pin-[a-z]+$/.test(key) && look[key].startsWith('#')).map((key) => look[key]);
    assert.equal(sixteen.length, 16);
    for (const [colors, isOwn] of [[sixteen, false], [own, true]]) for (const color of colors) {
      const [l, a, b] = labOf(color);
      const seen = [isOwn ? Math.min(most, Math.max(least, l)) : l, a, b];
      const c = Math.hypot(a, b) || 1, part = Math.min(c, 0.13) / c;
      const onBand = between(of(look, '--c-cards-text'), light1(shown([band(seen[0]), a * part, b * part])));
      if (onBand < 4.5) weak.push(`text on ${color} in ${name}: ${onBand.toFixed(2)}`);
      for (const ground of ['--c-cards-inset', '--c-raised-24d', '--c-ground']) {
        const mark = between(of(look, ground), light1(shown(seen)));
        if (mark < 3) weak.push(`${color} on ${ground} in ${name}: ${mark.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(weak, []);
});

test('what stands on the band of a project has the color of its text, and the marks of its sessions below keep their own', () => {
  const css = withoutComments(read('active-top.css'));
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const large = '.active-cards:is([data-size="large"], [data-size="two"]) .top-head';
  const bodyOf = (selector) => rules.filter((rule) => rule.selector === selector).map(({ body }) => body).join();
  assert.match(bodyOf(large), /background: var\(--band\); color: var\(--c-cards-text\)/);
  assert.match(bodyOf(`${large} :is(.project-new-btn, .project-more-btn)`), /color: inherit/);
  assert.match(bodyOf('.card-project'), /color: inherit/);
  assert.doesNotMatch(bodyOf('.top-count'), /(^|[^-])color:/);
  // White on a white card is not seen.
  assert.deepEqual(rules.filter(({ selector, body }) => /(^|[;{\s])(outline-)?color: var\(--c-cards-text\)/.test(body) && !selector.includes('.top-head')).map(({ selector }) => selector), []);
});

test('no two projects look alike, also to somebody who does not see red or green, and none as a warning of the context', () => {
  const linear = (color) => channels(color).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const times = (rows, v) => rows.map((row) => row.reduce((sum, part, i) => sum + part * v[i], 0));
  // As in pin-colors.test.js: Machado, Oliveira and Fernandes 2009, and the distance in OKLab.
  const eyes = {
    'all colors': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    'no red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    'no green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  };
  const seen = (rgb) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]],
    times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt));
  const far = (a, b, eye) => { const [p, q] = [a, b].map((color) => seen(times(eye, linear(color)).map((v) => Math.min(1, Math.max(0, v))))); return 100 * Math.hypot(...p.map((v, i) => v - q[i])); };
  const alike = [];
  for (const [name, look] of Object.entries({ dark, light })) for (const kind of ['', 'band-']) {
    const all = Array.from({ length: 8 }, (_, i) => look[`--c-project-${kind}${i + 1}`]);
    for (const [who, eye] of Object.entries(eyes)) all.forEach((a, i) => all.slice(i + 1).forEach((b, k) => { if (far(a, b, eye) < 5.5) alike.push(`${kind}${i + 1} and ${i + k + 2} in ${name}, ${who}: ${far(a, b, eye).toFixed(1)}`); }));
    if (!kind) for (const warning of ['--c-waiting-fill-77', '--c-failed-fill-63']) all.forEach((color, i) => { if (far(color, look[warning], eyes['all colors']) < 12) alike.push(`${i + 1} and ${warning} in ${name}`); });
  }
  assert.deepEqual(alike, []);
});
