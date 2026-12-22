'use strict';
// history-export.js: a conversation as one Markdown file, for the message
// history (public/history-save.js).
//
// Main reads the transcript itself, line by line from the start: the page has
// only the part that is on screen, and 100 MB must not stand in memory. The
// page says which session or agent, never which file. Where the file goes, the
// user says in the system's dialog, and it is put there whole or not at all.
//
// createHistoryExport needs no Electron.

const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { withoutFolders } = require('./log-detail');
const { two } = require('./values');
const { tryWhileHeld } = require('./write-whole');
const { begin } = require('./unfinished');
const {
  historyBlocks, historyMarkdownOf, historyRole, historyTyped, historyWithoutTags,
} = require('./public/history-text');

const CHUNK_BYTES = 256 * 1024;

/** The lines of a file from its start, up to the size it has now. */
async function* linesFromStart(filePath) {
  const file = await fsp.open(filePath, 'r');
  try {
    const { size } = await file.stat();
    let held = [];
    for (let pos = 0; pos < size;) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - pos)), 0, Math.min(CHUNK_BYTES, size - pos), pos);
      if (!bytesRead) throw new Error('The transcript got shorter while it was read');
      pos += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      let from = 0;
      for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, from)) {
        yield Buffer.concat([...held, chunk.subarray(from, nl)]).toString('utf8');
        held = [];
        from = nl + 1;
      }
      if (from < bytesRead) held.push(chunk.subarray(from));
    }
    if (held.length) yield Buffer.concat(held).toString('utf8');
  } finally {
    await file.close();
  }
}

// --- Markdown ---

/** Text in a fence that is longer than any run of backticks in it. */
function fenced(text, lang = '') {
  let longest = 2;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/** A message whose last code block was never closed must not swallow the next message. */
function closed(markdown) {
  let open = null;
  for (const line of markdown.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!mark) continue;
    if (!open) { if (mark[1][0] === '~' || !mark[2].includes('`')) open = mark[1]; } else if (mark[1][0] === open[0] && mark[1].length >= open.length && !mark[2].trim()) open = null;
  }
  return open ? `${markdown}\n${open}` : markdown;
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content ? JSON.stringify(content, null, 2) : '';
  return content.map((b) => (b && b.type === 'image' ? '[Image]' : b && typeof b.text === 'string' ? b.text : JSON.stringify(b))).join('\n');
}

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function toolCall({ name, input }) {
  const title = `**${oneLine(name) || 'Tool'}**`;
  if (name === 'Bash' && typeof input?.command === 'string') return `${title}\n\n${fenced(input.command, 'sh')}`;
  return `${title}\n\n${fenced(JSON.stringify(input ?? {}, null, 2), 'json')}`;
}

function timeOf(timestamp) {
  const d = new Date(timestamp);
  if (!timestamp || isNaN(d)) return '';
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Takes the entries of a transcript in order and answers the Markdown of each,
 * '' for one that has nothing to show. only: a Set of the uuids that are
 * wanted, or null for all; the result of a wanted tool call comes with it.
 */
function createHistoryExport({ tools, only = null }) {
  const names = new Map(); // tool call -> its name, for the result that follows
  let speaker = null;
  const stats = { messages: 0 };

  function parts(entry) {
    const wanted = !only || only.has(entry.uuid);
    const role = historyRole(entry);
    if (!role) return [];
    const typed = role === 'user' && wanted ? historyTyped(entry) : '';
    const out = [];
    const say = (who, text) => out.push({ who, text });
    if (typed) say('User', typed.startsWith('! ') ? fenced(typed.slice(2), 'sh') : closed(typed));
    for (const block of historyBlocks(entry)) {
      if (block.type === 'tool_result') {
        if (!tools || !(wanted || names.has(block.tool_use_id))) continue;
        const text = resultText(block.content || block.output);
        const name = names.get(block.tool_use_id);
        say('Claude', `Result${name ? ` of ${name}` : ''}${text.trim() ? `:\n\n${fenced(text)}` : ': nothing'}`);
      } else if (!wanted) {
        continue;
      } else if (block.type === 'tool_use') {
        if (!tools) continue;
        names.set(block.id, oneLine(block.name));
        say('Claude', toolCall(block));
      } else if (block.type === 'thinking' && tools && typeof block.thinking === 'string' && block.thinking.trim()) {
        say('Claude', `Thinking:\n\n${fenced(block.thinking)}`);
      } else if (block.type === 'text' && role === 'assistant' && typeof block.text === 'string' && block.text.trim()) {
        say('Claude', closed(block.text.trim()));
      }
    }
    if (role === 'user' && wanted && !typed && tools && !entry.isMeta) {
      // What a command answered, a summary, a note of a program: shown in the history, so it is here too.
      const text = historyWithoutTags(historyMarkdownOf(entry), ['system-reminder', 'local-command-caveat'])
        .replace(/<\/?(?:bash|local-command)-(?:stdout|stderr)>/g, '').trim();
      if (text) say('Note', fenced(text));
    }
    return out;
  }

  return {
    stats,
    take(entry) {
      const said = parts(entry);
      if (said.length) stats.messages++;
      const time = timeOf(entry.timestamp);
      return said.map(({ who, text }) => {
        // One heading for all that Claude does in a row.
        const heading = who === speaker && who === 'Claude' ? '' : `## ${who}${time ? ` \u00b7 ${time}` : ''}\n\n`;
        speaker = who;
        return `\n${heading}${text}\n`;
      }).join('');
    },
  };
}

/** source: a transcript, or several, the earliest first. Writes it to `target`. Answers { messages }. A file that is there is replaced only once the new one is complete. */
async function writeHistoryExport(source, target, { title, sessionId, tools, only }) {
  const making = path.join(path.dirname(target), `.${crypto.randomBytes(6).toString('hex')}.part`);
  const output = createHistoryExport({ tools, only });
  const end = begin([path.resolve(making)]);
  try {
    const file = await fsp.open(making, 'wx');
    let some = `# ${oneLine(title) || 'Conversation'}\n\nSession \`${sessionId}\`\n`;
    try {
      for (const one of [source].flat()) {
        for await (const line of linesFromStart(one)) {
          if (!line.trim()) continue;
          let entry;
          try { entry = JSON.parse(line); } catch { continue; } // a line that is being written
          if (entry && typeof entry === 'object') some += output.take(entry);
          if (some.length > CHUNK_BYTES) { await file.writeFile(some); some = ''; }
        }
      }
      await file.writeFile(some);
    } finally {
      await file.close();
    }
    await tryWhileHeld(() => fsp.rename(making, target));
  } catch (err) {
    await fsp.rm(making, { force: true }).catch(() => {});
    throw err;
  } finally { end(); }
  return output.stats;
}

/** A name every system takes, from the title of a session. */
function exportFileName(title) {
  const name = oneLine(String(title ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')).slice(0, 80).replace(/^[. ]+|[. ]+$/g, '');
  return `${!name || /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(name.split('.')[0]) ? `conversation ${name}`.trim() : name}.md`;
}

/** sourceOf(sessionId, agentKey) gives the transcript, or null. */
function registerHistoryExport({ ipcMain, dialog, registry, log, sourceOf }) {
  ipcMain.handle('export-history', async (event, sessionId, options) => {
    const { agentKey = null, title = '', tools = true, only = null, parts = [] } = options || {};
    try {
      const source = typeof sessionId === 'string' && await sourceOf(sessionId, agentKey);
      const sources = [];
      // Earlier sessions the same work went on from (public/history-parts.js).
      for (const id of Array.isArray(parts) ? parts : []) sources.push(typeof id === 'string' && await sourceOf(id, null));
      sources.push(source);
      if (!sources.every(Boolean)) return { error: 'This conversation is no longer there.' };
      const { canceled, filePath } = await dialog.showSaveDialog(registry.windowOf(event), {
        title: 'Export the conversation', defaultPath: exportFileName(title), filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (canceled || !filePath) return { canceled: true };
      if (path.extname(filePath).toLowerCase() === '.jsonl') return { error: 'A transcript of Claude Code has this ending. Choose a name that ends in .md.' };
      const { messages } = await writeHistoryExport(sources, filePath, {
        title, sessionId, tools: tools !== false, only: Array.isArray(only) ? new Set(only) : null,
      });
      return { messages, name: path.basename(filePath) };
    } catch (err) {
      log.warn(`[history] export: ${withoutFolders(err.message)}`);
      return { error: err.message };
    }
  });
}

module.exports = { writeHistoryExport, exportFileName, registerHistoryExport };
