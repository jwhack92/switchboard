// limit-why.js: "what used my limit", in "Plan usage" (plan-use.js): the row of hours with the
// jumps of a limit, and the words for how much of it was used on this computer.
//
// Main has the numbers (limit-why.js and token-usage-limits.js in the root). They are
// estimates, so all that is told here is whole points, or "about".
//
// Titles come from outside: only ever set as text.

(function () {
  'use strict';

  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const MARKS = 4;            // so many jumps have their number over the row
  const MARK_POINTS = 2;
  const MARK_APART = 0.07;    // of the width: nearer to each other the numbers would touch
  const TELLING_POINTS = 2;   // of less nothing is said about where it came from

  const FAMILY = /fable|mythos|opus|sonnet|haiku/;

  /** The part of a model's id a limit is for: 'opus' of 'seven_day_opus', 'sonnet-5-5' of 'weekly_scoped:Sonnet 5.5'; '' for one of all models. */
  function familyOf(key) {
    const text = String(key ?? '').toLowerCase();
    const model = text.includes(':') ? text.slice(text.indexOf(':') + 1).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : FAMILY.exec(text)?.[0] || '';
    return FAMILY.test(model) ? model : '';
  }
  /** Whether it is known which sessions a limit counts. */
  const canSay = (key) => key === 'five' || key === 'week' || familyOf(key) !== '';

  const nameOf = (key, name) => (key === 'five' ? 'The limit of five hours' : key === 'week' ? 'The limit of the week' : `The limit “${name || key}”`);
  const pointsText = (points) => (Math.round(points) < 1 ? 'less than 1 point' : `${Math.round(points)} ${Math.round(points) === 1 ? 'point' : 'points'}`);
  /** Beside the share of a session: '' when it is too little to name, or not known. */
  const shareText = (share, here) => (here !== null && here !== undefined && share * here >= 1 ? `about ${pointsText(share * here)}` : '');

  /** What is told of the time in which nobody asked for the limit. time(ms): a moment in words. */
  function gapText(gaps, time) {
    if (!gaps.length) return '';
    const points = gaps.reduce((sum, gap) => sum + gap.points, 0);
    const longest = gaps.reduce((a, b) => (b.toMs - b.fromMs > a.toMs - a.fromMs ? b : a));
    const when = `from ${time(longest.fromMs)} to ${time(longest.toMs)}`;
    const which = gaps.length === 1 ? `The history has a gap ${when}` : `The history has ${gaps.length} gaps, the longest ${when}`;
    const least = gaps.some((gap) => gap.isLost) ? 'at least ' : '';
    if (!points) return `${which}: Switchboard was not running, or got no answer.`;
    return `${which}: Switchboard was not running, or got no answer. The limit went up by ${least}${pointsText(points)} in ${gaps.length === 1 ? 'it' : 'them'}.`;
  }

  /** The lines over the list: how far the limit rose, and where that came from. */
  function linesOf({ points, outside, gaps, isOther }, limit, time) {
    if (points === null) return ['How this limit went up in this time is not known: Switchboard did not read it then.'];
    const isWhole = Number.isInteger(points);
    const lines = [points === 0 ? `${limit} did not go up ${gaps.some((gap) => gap.isLost) ? 'while it was read' : 'in this time'}.` : `${limit} went up by ${isWhole || points < 1 ? '' : 'about '}${pointsText(points)} in this time.`];
    if (points >= TELLING_POINTS) {
      if (outside > 0) lines.push(`Not from this computer: about ${pointsText(outside)}. That is another computer, the web, the cloud or the Claude app.`);
      else if (outside === 0) lines.push('It roughly fits what was used on this computer.');
      else lines.push('Whether all of it is from this computer cannot be told.');
    }
    if (isOther) lines.push('Another account or plan was read during this time. What each of them went up by is added.');
    const gap = gapText(gaps, time);
    if (gap) lines.push(gap);
    return lines;
  }

  /** The bins in which the limit rose twice as much as in the middle one of the others in which something was used. */
  function jumpsOf(bins) {
    const active = bins.filter((bin) => bin.points > 0 || bin.share > 0);
    return bins.map((bin) => {
      if (bin.points < MARK_POINTS) return false;
      const others = active.filter((other) => other !== bin).map((other) => other.points).sort((a, b) => a - b);
      return bin.points >= 2 * (others[others.length >> 1] ?? 0);
    });
  }

  /** Those of them that get their number written over them: the largest, not too near to each other. */
  function marksOf(bins) {
    const jumps = jumpsOf(bins);
    const marks = [];
    for (const [i, bin] of [...bins.entries()].sort((a, b) => b[1].points - a[1].points)) {
      if (marks.length === MARKS) break;
      if (!jumps[i]) continue;
      if (marks.every((other) => Math.abs(other - i) / bins.length >= MARK_APART)) marks.push(i);
    }
    return marks;
  }

  /** The line in the status bar. */
  function riseText({ key, points, fromMs, toMs, outside, session }, title) {
    const minutes = Math.max(5, Math.round((toMs - fromMs) / (5 * MINUTE)) * 5);
    const first = `${nameOf(key)} rose ${pointsText(points)} in ${minutes} minutes`;
    if (outside !== null && outside * 2 >= points) return `${first}, mostly not from this computer.`;
    if (!session) return `${first}, and no session here used it.`;
    const name = title ? `“${title}”` : 'a session that is not in the list';
    return session.share >= 0.5 ? `${first}, most likely through ${name}.` : `${first}: several sessions had a part in it, ${name} the largest.`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { familyOf, canSay, nameOf, shareText, linesOf, marksOf, riseText };
  if (typeof document === 'undefined') return;

  const el = makeEl;

  /** The names under the row: the days of a week, else where it begins. */
  function axisOf({ bins, stepMs }, time) {
    const axis = el('div', 'lw-axis');
    axis.setAttribute('aria-hidden', 'true');
    const put = (i, text) => {
      const name = el('span', '', text);
      name.style.left = `${(i / bins.length) * 100}%`;
      axis.append(name);
    };
    if (bins.length * stepMs <= DAY + HOUR) put(0, time(bins[0].atMs));
    else bins.forEach(({ atMs }, i) => { if (new Date(atMs).getHours() === 0 && i < bins.length * 0.94) put(i, new Date(atMs).toLocaleDateString(undefined, { weekday: 'short' })); });
    const now = el('span', 'is-now', 'now');
    if (bins.length * stepMs <= DAY + HOUR) axis.append(now);
    return axis;
  }

  /**
   * The row of hours. picked: { fromMs, toMs } or null; time(ms): a moment in words.
   * onPick({ fromMs, toMs }) is called with null when the picked one is clicked again.
   */
  function hoursOf(data, { picked, time, onPick }) {
    const { bins, stepMs, toMs } = data;
    const root = el('div', 'lw');
    const say = el('p', 'lw-say');
    const row = el('div', 'lw-hours');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `Use over time, ${stepMs >= HOUR ? 'hour by hour' : `every ${stepMs / MINUTE} minutes`}`);
    const most = Math.max(0, ...bins.map((bin) => bin.share)) || 1;
    const marks = marksOf(bins);
    const jumps = jumpsOf(bins);
    const startOf = (bin) => Math.max(bin.atMs, data.fromMs); // the limit can begin in the middle of an hour
    const endOf = (bin) => Math.min(bin.atMs + stepMs, toMs);
    const isIn = (bin) => !!picked && picked.fromMs < bin.atMs + stepMs && picked.toMs > bin.atMs;
    const words = (bin) => {
      const share = bin.share > 0 ? `${bin.share < 0.01 ? 'less than 1' : Math.round(bin.share * 100)}% of the use here` : 'nothing used here';
      const up = bin.points >= 0.5 ? `the limit went up by ${pointsText(bin.points)}` : '';
      const rise = !bin.isGap ? up : up ? `${up} and was not read all the time` : 'the limit was not read all the time';
      return `${time(startOf(bin))} to ${time(endOf(bin))}: ${[share, rise].filter(Boolean).join(', ')}`;
    };
    const chosen = bins.filter(isIn);
    const rest = !picked ? 'Click a bar to see which sessions worked then.' : chosen.length === 1 ? words(chosen[0]) : '';
    say.textContent = rest;
    const buttons = bins.map((bin, i) => {
      const button = el('button', `lw-hour${bin.isGap ? ' is-gap' : ''}${jumps[i] ? ' is-jump' : ''}`);
      button.dataset.key = `hour ${bin.atMs}`;
      button.setAttribute('aria-label', words(bin));
      button.setAttribute('aria-pressed', String(isIn(bin)));
      const bar = el('span', 'lw-bar');
      bar.style.height = `${(bin.share / most) * 100}%`;
      button.append(bar);
      if (marks.includes(i)) {
        const mark = el('span', `lw-mark${i < bins.length * 0.05 ? ' is-first' : i >= bins.length * 0.95 ? ' is-last' : ''}`, `+${Math.round(bin.points)}`);
        mark.setAttribute('aria-hidden', 'true');
        button.append(mark);
      }
      button.addEventListener('pointerenter', () => { say.textContent = words(bin); });
      button.addEventListener('focus', () => { say.textContent = words(bin); });
      button.addEventListener('blur', () => { say.textContent = rest; });
      button.addEventListener('click', () => onPick(isIn(bin) ? null : { fromMs: startOf(bin), toMs: endOf(bin) }));
      return button;
    });
    // One stop for the Tab key, and the arrows go along the row.
    let at = Math.max(0, bins.findIndex(isIn));
    if (!picked) at = bins.length - 1;
    buttons.forEach((button, i) => { button.tabIndex = i === at ? 0 : -1; });
    row.addEventListener('focusin', (e) => {
      const next = buttons.indexOf(e.target.closest('.lw-hour'));
      if (next < 0) return;
      buttons[at].tabIndex = -1;
      buttons[at = next].tabIndex = 0;
    });
    row.addEventListener('keydown', (e) => {
      const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (next === undefined || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      buttons[Math.max(0, Math.min(buttons.length - 1, next))].focus();
    });
    row.addEventListener('pointerleave', () => { say.textContent = row.contains(document.activeElement) ? words(bins[at]) : rest; });
    row.append(...buttons);
    root.append(row, axisOf(data, time), say);
    return root;
  }

  /** As high as the row, while it is asked for: what is below does not move when it comes. */
  function waitingRow() {
    const root = el('div', 'lw');
    const row = el('div', 'lw-hours');
    root.append(row, el('div', 'lw-axis'), el('p', 'lw-say', 'Looking at the hours…'));
    return root;
  }

  window.LimitWhy = { canSay, nameOf, familyOf, shareText, linesOf, riseText, hoursOf, waitingRow };
})();
