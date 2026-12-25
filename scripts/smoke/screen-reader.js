'use strict';

// What a screen reader is told, read from the accessibility tree of the real page
// over the DevTools protocol. The tour (tour.js) opens every view, menu and dialog
// and has this look at each of them. Alone: npm run smoke -- --only screen-reader
//
// Found is: a control, dialog, list or picture without a name, or with one that is
// only a sign; what takes the keyboard and does not say what it is; what is clicked
// with the mouse and is out of reach for the keyboard; a reference to what is not
// there; and text with less contrast than 4.5 to 1 (3 to 1 when large) in either
// look. A new control without a name fails the run, with the click that showed it.
//
// SMOKE_TREES=<dir> also writes each tree as text, to read what is said in order.

const fs = require('fs');
const path = require('path');

const CONTROLS = new Set(['button', 'link', 'checkbox', 'radio', 'textbox', 'searchbox', 'combobox', 'listbox', 'option', 'tab', 'switch',
  'slider', 'spinbutton', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem', 'PopUpButton', 'ColorWell', 'Date', 'DisclosureTriangle']);
const NAMED = new Set([...CONTROLS, 'dialog', 'alertdialog', 'menu', 'tree', 'grid', 'tablist', 'region', 'img', 'image', 'progressbar', 'meter', 'Iframe', 'radiogroup']);
const VALUES = ['expanded', 'checked', 'pressed', 'selected', 'disabled', 'level', 'modal', 'live', 'invalid', 'hasPopup'];

const text = (value) => String(value?.value ?? '').trim();
/** Has a letter or a digit in any script. "×" and "▸" are read as what they are called, or not at all. */
const isWord = (name) => /[\p{L}\p{N}]/u.test(name);

/** What is wrong with the names of a tree. Each: { kind, role, name, id: the node in the page }. */
function readTree(nodes) {
  const found = [];
  for (const node of nodes) {
    if (node.ignored) continue;
    const role = text(node.role), name = text(node.name);
    const props = Object.fromEntries((node.properties || []).map((one) => [one.name, one.value?.value]));
    const add = (kind) => found.push({ kind, role, name, id: node.backendDOMNodeId });
    if (NAMED.has(role) && !name) add('has no name');
    else if (CONTROLS.has(role) && !isWord(name)) add('has only a sign as its name');
    else if (props.focusable && ['generic', 'none', 'paragraph', 'StaticText', 'Section'].includes(role)) add('takes the keyboard and does not say what it is');
  }
  return found;
}

/** The tree as lines, as somebody hears it. */
function treeText(nodes) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const lines = [];
  const walk = (node, depth) => {
    let inner = depth;
    const role = text(node.role), name = text(node.name);
    if (!node.ignored && !['InlineTextBox', 'none'].includes(role) && !(role === 'generic' && !name)) {
      const states = (node.properties || []).filter((one) => VALUES.includes(one.name) && one.value.value !== false && one.value.value !== 'off')
        .map((one) => `${one.name}=${one.value.value}`);
      const said = text(node.description);
      lines.push(`${'  '.repeat(depth)}${role} ${JSON.stringify(name.slice(0, 160))}${states.length ? ` [${states.join(' ')}]` : ''}${said ? ` -- ${said.slice(0, 120)}` : ''}${text(node.value) ? ` = ${text(node.value).slice(0, 60)}` : ''}`);
      inner++;
    }
    for (const id of node.childIds || []) if (byId.has(id)) walk(byId.get(id), inner);
  };
  if (nodes[0]) walk(nodes[0], 0);
  return lines.join('\n');
}

/** Runs in the page. Its parts are shared by the two looks into it. */
const IN_PAGE = `(() => {
  if (window.smokeReader) return;
  const where = (el) => { let at = ''; for (let one = el, i = 0; one && one !== document.body && i < 3; one = one.parentElement, i++) {
    at = (one.id ? '#' + one.id.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '*') : one.localName + [...one.classList].slice(0, 3).map((c) => '.' + c).join('')) + (at && ' > ') + at; if (one.id) break; } return at; };
  const TAKES = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"], label, [role="option"], [role^="menuitem"], [role="treeitem"]';
  // Text that the terminal and the editor draw has colors of its own (terminal-themes.js, editor-colors-setup.js).
  const OWN = '.xterm, .cm-editor, svg, iframe, [aria-hidden="true"]';
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const colors = new Map();
  const channels = (css) => {
    if (!colors.has(css)) { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; colors.set(css, [r, g, b, a / 255]); }
    return colors.get(css);
  };
  const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  // A color on its way to the other look is neither.
  const still = document.head.appendChild(document.createElement('style'));
  still.textContent = '*, *::before, *::after, *::placeholder { transition: none !important; }';
  still.disabled = true;
  window.smokeReader = {
    where,
    /** Not a drawing that only goes with a name beside it, and not the box CodeMirror scrolls its text in. */
    named: (el) => el.nodeType === 1 && !el.matches('svg:not([role]), .cm-scroller'),
    /** Clicked with the mouse only, and names of ids that are not there. */
    reach() {
      const found = [];
      for (const el of document.querySelectorAll('body *')) {
        for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'aria-owns']) {
          const ids = el.getAttribute(attr);
          if (ids && el.checkVisibility() && !(attr === 'aria-controls' && el.getAttribute('aria-expanded') === 'false')) for (const id of ids.split(/\\s+/)) if (id && !document.getElementById(id)) found.push([attr + ' names what is not there', where(el)]);
        }
        if (el.closest('svg, .xterm, .cm-editor') || getComputedStyle(el).cursor !== 'pointer' || !el.checkVisibility({ visibilityProperty: true })) continue;
        const up = el.parentElement;
        if (up && getComputedStyle(up).cursor === 'pointer') continue; // the outermost one is what is clicked
        if (el.closest(TAKES) || el.querySelector(TAKES)) continue;
        found.push(['is out of reach for the keyboard', where(el) + ' ' + JSON.stringify(el.textContent.trim().slice(0, 40))]);
      }
      return found;
    },
    /** Text that is hard to read, over the ground it stands on. */
    /** While both looks are read. The layout in between has the colors settle before anything may move again. */
    hold(on) {
      void document.body.offsetHeight;
      still.disabled = !on;
      void document.body.offsetHeight;
      // A row that slides in is pale until it is there (sidebar-motion.js), and no stylesheet stops that.
      if (on) for (const moves of document.getAnimations()) if (Number.isFinite(moves.effect?.getComputedTiming().endTime)) moves.finish();
    },
    contrast(look) {
      const found = [], grounds = new Map(), opacities = new Map();
      const opacityOf = (el) => {
        if (!el) return 1;
        if (!opacities.has(el)) opacities.set(el, Number(getComputedStyle(el).opacity) * opacityOf(el.parentElement));
        return opacities.get(el);
      };
      // One that is placed outside of its parent stands on what is behind it: the name of a session on its card.
      const behind = (el) => {
        const at = el.parentElement;
        if (getComputedStyle(el).position !== 'absolute') return at;
        const box = el.getBoundingClientRect(), y = box.top + box.height / 2;
        for (let one = at; one; one = one.parentElement) { const its = one.getBoundingClientRect(); if (y >= its.top && y <= its.bottom) return one; }
        return at;
      };
      const groundOf = (el) => {
        if (!el) return channels(getComputedStyle(document.documentElement).getPropertyValue('--c-ground')).slice(0, 3);
        if (grounds.has(el)) return grounds.get(el);
        const style = getComputedStyle(el);
        const ground = style.backgroundImage !== 'none' && !/^linear-gradient\\(rgba\\(0, 0, 0, 0\\)/.test(style.backgroundImage) ? null : ((under, own) => (own[3] === 1 ? own.slice(0, 3) : under && over(own, under)))(groundOf(behind(el)), channels(style.backgroundColor));
        grounds.set(el, ground);
        return ground;
      };
      const texts = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push([node.parentElement, node.data]);
      // What is typed in a field, or what stands in it until then.
      for (const el of document.querySelectorAll('input:not([type="checkbox"], [type="radio"]), textarea')) texts.push([el, el.value || el.placeholder, el.value ? null : '::placeholder']);
      const seen = new Set();
      for (const [el, said, part] of texts) {
        if (!/[\\p{L}\\p{N}]/u.test(said) || seen.has(el) || el.closest(OWN)) continue;
        seen.add(el);
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) || el.closest(':disabled, [aria-disabled="true"], .disabled, .held-gone')) continue; // what is off may be pale
        const opacity = opacityOf(el), ground = groundOf(el), style = getComputedStyle(el, part);
        if (!ground) continue;
        const [r, g, b, a] = channels(style.color);
        const ink = over([r, g, b, a * opacity], ground);
        const [high, low] = [light(ink), light(ground)].sort((x, y) => y - x);
        const ratio = (high + 0.05) / (low + 0.05), size = parseFloat(style.fontSize);
        const needs = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        if (ratio < needs - 0.005) found.push(['is pale in ' + look, where(el), ratio.toFixed(2) + ' ' + style.color + (opacity < 1 ? ' at ' + opacity.toFixed(2) : '') + ' on ' + ground.map(Math.round) + ' ' + JSON.stringify(said.trim().slice(0, 30))]);
      }
      return found;
    },
  };
})()`;

/** Looks at one window. found: by fault, the click that showed it first. */
function createReader(page) {
  const found = new Map();
  const add = (fault, name) => { if (!found.has(fault)) found.set(fault, name); };
  let count = 0;

  async function look(name) {
    count++;
    await page.eval(IN_PAGE);
    const { nodes } = await page.send('Accessibility.getFullAXTree');
    for (const { kind, role, name: said, id } of readTree(nodes)) {
      const { object } = await page.send('DOM.resolveNode', { backendNodeId: id }).catch(() => ({}));
      if (!object) continue; // it has gone meanwhile
      const { result } = await page.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: 'function () { return smokeReader.named(this) && smokeReader.where(this); }' });
      if (!result.value) continue;
      add(`${kind}: ${role} ${result.value}${said ? ` ${JSON.stringify(said)}` : ''}`, name);
    }
    for (const [kind, where] of await page.eval('smokeReader.reach()')) add(`${kind}: ${where}`, name);
    await page.eval('smokeReader.hold(true)');
    for (const scheme of ['dark', 'light']) {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      for (const [kind, where, how] of await page.eval(`smokeReader.contrast('${scheme}')`)) if (![...found.keys()].some((one) => one.startsWith(`${kind}: ${where} (`))) add(`${kind}: ${where} (${how})`, name);
    }
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    await page.eval('smokeReader.hold(false)');
    if (process.env.SMOKE_TREES) {
      fs.mkdirSync(process.env.SMOKE_TREES, { recursive: true });
      fs.writeFileSync(path.join(process.env.SMOKE_TREES, `${page.targetId.slice(0, 4)}-${String(count).padStart(3, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.txt`), treeText(nodes) + '\n');
    }
  }

  return { look, add, faults: () => [...found].map(([fault, name]) => `${fault} (${name})`), count: () => count };
}

module.exports = { createReader, readTree, treeText };
