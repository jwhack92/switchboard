#!/usr/bin/env node
'use strict';

// Screenshots of the stand-in page's sidebar, and the scenarios' checks.
//
//   node scripts/standin/shoot.js --root <stand-in dir> --out <dir>
//     [--scenarios a,b] [--widths 185,340,444]
//
// Playwright is not a dependency of this repo: it is taken from SB_PLAYWRIGHT
// (the folder of an installed playwright package), else from require().
// Prints PASS|FAIL <scenario>@<width> <check>, writes report.json and one PNG
// per scenario and width; exits 1 on any FAIL or page error.
//
// Checks: noScroll (the list fits the part of it that is on screen); count and
// visible (selector); text (selector, first match); px (selector, prop, first
// match); css (selector, prop, every match, and at least one); metric (name:
// topBlockPx | rowPx). The number ones take equals, min, max.
// Optional: at [widths]; owner 'b'; before
// [{ action: 'scrollTo'|'hover'|'leave'|'inject'|'wait', selector|code|ms }],
// which gets a page of its own so it cannot change what other checks see.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { parseArgs } = require('./make-standin');

const VIEWPORT = { width: 1896, height: 728 };
const SCALE = 1.35;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

function withinBounds(check, value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return false;
  const bounds = ['equals', 'min', 'max'].filter(k => check[k] !== undefined);
  if (!bounds.length) return false;
  return bounds.every(k => (k === 'equals' ? value === check.equals : k === 'min' ? value >= check.min : value <= check.max));
}

function evaluate(check, got) {
  if (check.check === 'noScroll') return !!got && got.scrollHeight <= got.clientHeight;
  if (check.check === 'text') return got === check.equals;
  if (check.check === 'css') return Array.isArray(got) && got.length > 0 && got.every(v => v === check.equals);
  return withinBounds(check, got);
}

// Runs in the page: what the check looks at.
function measure(check) {
  const all = () => [...document.querySelectorAll(check.selector)];
  const style = (el) => getComputedStyle(el).getPropertyValue(check.prop);
  const height = (el) => (el ? Math.round(el.getBoundingClientRect().height) : null);
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  switch (check.check) {
    case 'noScroll': {
      const list = document.getElementById('sidebar-content');
      // #sidebar is 100vh, so the list runs on under the status bar: what
      // #app-container cuts off is not room.
      const clip = document.getElementById('app-container').getBoundingClientRect().bottom;
      const hidden = Math.max(0, Math.round(list.getBoundingClientRect().bottom - clip));
      return { scrollHeight: list.scrollHeight, clientHeight: list.clientHeight - hidden };
    }
    case 'count': return all().length;
    case 'visible': return all().filter(shown).length;
    case 'text': return all().length ? all()[0].textContent.replace(/\s+/g, ' ').trim() : null;
    case 'px': return all().length ? parseFloat(style(all()[0])) : null;
    case 'css': return all().map(style);
    case 'metric':
      if (check.name === 'rowPx') return height([...document.querySelectorAll('#sidebar-content .session-item')].find(shown));
      if (check.name === 'topBlockPx') {
        const top = (id) => document.getElementById(id).getBoundingClientRect().top;
        return Math.round(top('sidebar-content') - top('sidebar'));
      }
      return null;
    default: return null;
  }
}

function describe(check, got) {
  const what = [check.check, check.name || check.selector, check.prop].filter(Boolean).join(' ');
  const want = ['equals', 'min', 'max'].filter(k => check[k] !== undefined).map(k => `${k} ${JSON.stringify(check[k])}`).join(' ');
  return `${what} ${want}`.trim() + ` (got ${JSON.stringify(got)})`;
}

function serve(root) {
  const base = path.resolve(root);
  const server = http.createServer((req, res) => {
    const file = path.join(base, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function loadPlaywright() {
  const from = process.env.SB_PLAYWRIGHT || 'playwright';
  try {
    return require(from);
  } catch (err) {
    console.error(`Playwright not found (${from}): ${String(err.message).split('\n')[0]}`);
    console.error('Set SB_PLAYWRIGHT to an installed playwright package, or open <root>/public/index.html#scenario=today in a browser.');
    return null;
  }
}

async function runAction(page, step) {
  if (step.action === 'scrollTo') await page.locator(step.selector).first().evaluate(el => el.scrollIntoView({ block: 'center' }));
  else if (step.action === 'hover') await page.locator(step.selector).first().hover({ timeout: 3000 });
  else if (step.action === 'leave') await page.mouse.move(VIEWPORT.width - 5, 5);
  else if (step.action === 'inject') await page.evaluate(step.code);
  else if (step.action === 'wait') await page.waitForTimeout(step.ms);
  else throw new Error('unknown action ' + step.action);
}

async function shoot({ root, out, names, widths }) {
  const playwright = loadPlaywright();
  if (!playwright) return 2;
  const results = [];
  let server = null;
  let browser = null;
  let failed = false;
  const report = (scenario, width, pass, text) => {
    if (!pass) failed = true;
    results.push({ scenario, width, pass, check: text });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${scenario}@${width} ${text}`);
  };

  try {
    fs.mkdirSync(out, { recursive: true });
    server = await serve(root);
    const url = `http://127.0.0.1:${server.address().port}/public/index.html`;
    browser = await playwright.chromium.launch();

    // A fresh context each time: the page keeps state in storage.
    async function withPage(scenario, width, owner, use) {
      const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
      const errors = new Set();
      try {
        const page = await context.newPage();
        page.on('pageerror', err => errors.add(String(err.message || err)));
        page.on('response', (res) => { if (res.status() >= 400 && !res.url().endsWith('favicon.ico')) errors.add(`${res.status()} ${res.url()}`); });
        await page.goto(`${url}#scenario=${encodeURIComponent(scenario)}&owner=${owner}&width=${width}`);
        try {
          await page.waitForFunction(() => window.__standin && window.__standin.ready, null, { timeout: 15000 });
          await page.waitForTimeout(400);
          await use(page);
        } catch (err) {
          errors.add(String(err.message).split('\n')[0]);
        }
        for (const line of await page.locator('#__pageErrors li').allTextContents()) errors.add(line.split('\n')[0]);
      } finally {
        await context.close();
      }
      for (const error of errors) report(scenario, width, false, 'page-error: ' + error);
    }

    const run = async (page, scenario, width, check) => {
      try {
        for (const step of check.before || []) await runAction(page, step);
        if (check.before) await page.waitForTimeout(400);
        const got = await page.evaluate(measure, check);
        report(scenario, width, evaluate(check, got), describe(check, check.check === 'css' ? [...new Set(got)] : got));
      } catch (err) {
        report(scenario, width, false, describe(check, String(err.message).split('\n')[0]));
      }
    };

    for (const name of names) {
      for (const width of widths) {
        let checks = [];
        await withPage(name, width, 'a', async (page) => {
          const expect = await page.evaluate(n => window.STANDIN_SCENARIOS[n] && window.STANDIN_SCENARIOS[n].expect, name);
          checks = (expect || []).filter(c => !c.at || c.at.includes(width));
          const sidebar = page.locator('#sidebar');
          const actual = Math.round((await sidebar.boundingBox()).width);
          if (actual !== width) console.log(`NOTE ${name}@${width} the sidebar is ${actual} px wide (its CSS limits)`);
          await sidebar.screenshot({ path: path.join(out, `${name}-${width}.png`) });
          for (const check of checks) if (!check.before && !check.owner) await run(page, name, width, check);
        });
        for (const check of checks.filter(c => c.before || c.owner)) {
          await withPage(name, width, check.owner || 'a', page => run(page, name, width, check));
        }
      }
    }
  } finally {
    if (browser) await browser.close();
    if (server) server.close();
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
  return failed ? 1 : 0;
}

module.exports = { evaluate, shoot };

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.root || !args.out) {
    console.error('usage: shoot.js --root <stand-in dir> --out <dir> [--scenarios a,b] [--widths 185,340,444]');
    process.exit(2);
  }
  // The scenario names are read from the built page's own copy.
  const names = args.scenarios ? args.scenarios.split(',') : (() => {
    global.window = {};
    require(path.resolve(args.root, 'public', 'scenarios.js'));
    return Object.keys(global.window.STANDIN_SCENARIOS);
  })();
  const widths = (args.widths || '185,340,444').split(',').map(Number);
  shoot({ root: args.root, out: path.resolve(args.out), names, widths }).then(
    (code) => { process.exitCode = code; },
    (err) => { console.error(err); process.exitCode = 2; },
  );
}
