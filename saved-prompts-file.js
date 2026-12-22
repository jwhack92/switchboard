// Saved prompts as one Markdown file, for a backup or another computer:
//
//   # Saved prompts
//
//   ## Review
//
//   Project: C:\work\harbor        (left out for all projects)
//
//   ```text
//   the text, as many lines as it has
//   ```
//
// A file written by hand may leave out the fence: the text then runs to the
// next "## ". What is read is untrusted and is only ever text.
const { LIMITS, storedPromptText } = require('./public/prompt-text');

const HEADING = /^##[ \t]+(\S.*?)[ \t]*$/;
const PROJECT = /^Project:[ \t]*(\S.*?)[ \t]*$/;
const FENCE = /^(`{3,}|~{3,})[^`]*$/;
const MAX_PROMPTS = 2000;

function toMarkdown(prompts) {
  const parts = ['# Saved prompts'];
  for (const { name, text, projectPath } of prompts) {
    const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
    const fence = '`'.repeat(longest + 1);
    parts.push(`## ${name}`);
    if (projectPath) parts.push(`Project: ${projectPath}`);
    parts.push(`${fence}text\n${text}\n${fence}`);
  }
  return parts.join('\n\n') + '\n';
}

/** Where the fence that opens at `from` closes, or -1 when no fence opens there. */
function fenceEnd(lines, from) {
  const open = FENCE.exec(lines[from]);
  if (!open) return -1;
  const close = (line) => line[0] === open[1][0] && line.trimEnd().length >= open[1].length
    && [...line.trimEnd()].every((ch) => ch === open[1][0]);
  for (let i = from + 1; i < lines.length; i++) if (lines[i] && close(lines[i])) return i;
  return lines.length;
}

/** The text of one prompt from the lines under its name. */
function textOf(lines) {
  const first = lines.findIndex((line) => line.trim());
  if (first < 0) return '';
  const end = fenceEnd(lines, first);
  // Words after the fence: a text written by hand that begins with some code.
  const whole = end < 0 || lines.slice(end + 1).some((line) => line.trim());
  return whole ? lines.slice(first).join('\n').trimEnd() : lines.slice(first + 1, end).join('\n');
}

/** { prompts: [{ name, text, projectPath }], unread: names that have no usable text } */
function fromMarkdown(markdown) {
  const lines = String(markdown).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n');
  const sections = [];
  for (let i = 0; i < lines.length; i++) {
    const heading = HEADING.exec(lines[i]);
    if (heading) { sections.push({ name: heading[1], lines: [] }); continue; }
    if (!sections.length) continue;
    const { lines: own } = sections.at(-1);
    const end = fenceEnd(lines, i);
    if (end < 0) { own.push(lines[i]); continue; }
    own.push(...lines.slice(i, end + 1));
    i = end;
  }
  const prompts = [];
  const unread = [];
  for (const section of sections.slice(0, MAX_PROMPTS)) {
    const at = section.lines.findIndex((line) => line.trim());
    const project = at < 0 ? null : PROJECT.exec(section.lines[at]);
    const text = storedPromptText(textOf(project ? section.lines.slice(at + 1) : section.lines));
    const name = storedPromptText(section.name).slice(0, LIMITS.name);
    if (!text.trim() || !name || text.length > LIMITS.text) unread.push(name);
    else prompts.push({ name, text, projectPath: project ? storedPromptText(project[1]) : null });
  }
  unread.push(...sections.slice(MAX_PROMPTS).map((s) => s.name));
  return { prompts, unread };
}

module.exports = { toMarkdown, fromMarkdown };
