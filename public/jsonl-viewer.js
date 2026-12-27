// --- JSONL Message history Viewer ---
// Depends on globals: escapeHtml (utils.js), hideAllViewers, placeholder,
// terminalArea, jsonlViewer, jsonlViewerTitle, jsonlViewerSessionId, jsonlViewerBody (app.js)
// Depends on: renderMarkdownSafe, localImageUrl (markdown-sanitize.js),
// createHistoryPage, historyResults (history-page.js), history-later.js, history-read.js,
// historyJump (history-jump.js), ViewerPanel (viewer-panel.js),
// window.FileRefs (file-refs.js), window.decorateRendered (viewer-toolbar.js)

function renderJsonlText(text) {
  if (window.marked) {
    // Escape XML/HTML-like tags so they render as visible text, then allowlist
    // the parser's output. This used to be a local regex that only caught
    // `<tag ...>` shapes and left the parse result untouched; renderMarkdownSafe
    // is that same idea generalised (comments and declarations too) plus the
    // URL-scheme check, which the local regex could not do — `[x](javascript:…)`
    // is pure markdown with no tag in it. A transcript is attacker-reachable:
    // it is the verbatim text of whatever the session read, including a file
    // fetched from the network.
    return renderMarkdownSafe(text);
  }
  // Fallback if marked isn't loaded. Everything below is built from
  // escapeHtml() output, so the interpolations cannot carry markup and this
  // path needs no further sanitising.
  let html = escapeHtml(text);
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, '<pre class="jsonl-code-block"><code>$2</code></pre>');
  html = html.replace(/`([^`]+)`/g, '<code class="jsonl-inline-code">$1</code>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return html;
}

function formatDuration(ms) {
  if (ms < 1000) return ms + 'ms';
  const s = (ms / 1000).toFixed(1);
  return s + 's';
}

function makeInlineContent(className, bodyContent) {
  const wrapper = document.createElement('div');
  wrapper.className = className;
  const body = document.createElement('pre');
  body.className = 'jsonl-tool-body';
  body.style.display = '';
  const text = historyFill(body, bodyContent);
  wrapper.append(body, historyCopyButton('Copy'));
  historyFold(wrapper, text);
  return wrapper;
}

function makeCollapsible(className, headerText, bodyContent, startExpanded) {
  const wrapper = document.createElement('div');
  wrapper.className = className;
  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'jsonl-toggle' + (startExpanded ? ' expanded' : '');
  header.ariaExpanded = String(!!startExpanded);
  header.textContent = headerText;
  const body = document.createElement('pre');
  body.className = 'jsonl-tool-body';
  body.style.display = startExpanded ? '' : 'none';
  historyFill(body, bodyContent);
  header.onclick = () => {
    const showing = body.style.display !== 'none';
    body.style.display = showing ? 'none' : '';
    header.classList.toggle('expanded', !showing);
    header.ariaExpanded = String(!showing);
  };
  wrapper.append(header, body);
  if (className === 'jsonl-tool-result') wrapper.append(historyCopyButton('Copy'));
  return wrapper;
}

// --- Tool use rendering ---
// Renders tool calls in a bullet + indented content style matching Claude Code's terminal.

function toolBlock(color, label, summary, content) {
  const el = document.createElement('div');
  el.className = 'jsonl-tool-block';
  const header = document.createElement('div');
  header.className = 'jsonl-tool-header';
  header.innerHTML = '<span class="jsonl-tool-bullet" style="color:' + color + '">●</span>'
    + '<span class="jsonl-tool-name">' + escapeHtml(label) + '</span>'
    + (summary ? '<span class="jsonl-tool-summary">' + summary + '</span>' : '');
  el.appendChild(header);
  if (content) {
    const body = document.createElement('div');
    body.className = 'jsonl-tool-content';
    if (typeof content === 'string') {
      body.innerHTML = content;
    } else {
      body.appendChild(content);
    }
    el.appendChild(body);
  }
  return el;
}

function renderToolUse(block) {
  const name = block.name || 'unknown';
  const input = block.input || {};
  const renderer = toolRenderers[name];
  if (renderer) {
    try { return renderer(input, block); } catch {}
  }
  // MCP / computer-use tools with an action field
  if (input.action) {
    try { return renderMcpAction(name, input, block); } catch {}
  }
  // Default: collapsible JSON
  return toolBlock('var(--c-quiet-64d)', name, '', makeCollapsible('jsonl-tool-result', 'Input', input, true));
}

function renderMcpAction(name, input, block) {
  const action = input.action;
  // Short display name: strip mcp__ prefix, take last segment
  const shortName = name.replace(/^mcp__/, '').split('__').pop();
  const actionLabels = {
    type: 'Type',
    screenshot: 'Screenshot',
    click: 'Click',
    scroll: 'Scroll',
    hover: 'Hover',
    drag: 'Drag',
    key: 'Key',
    wait: 'Wait',
    javascript_exec: 'JS Exec',
    navigate: 'Navigate',
  };
  const label = actionLabels[action] || action;
  let summary = '<span class="jsonl-tool-detail">' + escapeHtml(shortName) + '</span>';
  let content = null;

  if (action === 'type' && input.text) {
    summary += ' <code>' + escapeHtml(input.text.length > 80 ? input.text.slice(0, 80) + '...' : input.text) + '</code>';
  } else if (action === 'click' && (input.x != null || input.selector)) {
    const target = input.selector || `(${input.x}, ${input.y})`;
    summary += ' <code>' + escapeHtml(target) + '</code>';
  } else if (action === 'key' && input.key) {
    summary += ' <code>' + escapeHtml(input.key) + '</code>';
  } else if (action === 'navigate' && input.url) {
    summary += ' <code>' + escapeHtml(input.url.length > 80 ? input.url.slice(0, 80) + '...' : input.url) + '</code>';
  } else if (action === 'scroll') {
    const dir = input.direction || (input.deltaY > 0 ? 'down' : 'up');
    summary += ' <span class="jsonl-tool-detail">' + escapeHtml(dir) + '</span>';
  } else if (action === 'javascript_exec' && input.text) {
    const pre = document.createElement('pre');
    pre.className = 'jsonl-tool-cmd-block';
    pre.textContent = input.text;
    content = pre;
  }

  return toolBlock('var(--c-violet-74)', label, summary, content);
}

function shortPath(p) {
  return (p || '').split(/[\\/]/).slice(-3).join('/');
}

// The header shows a short path, so the full one goes in as data for the click.
function markFileRef(el, filePath, line) {
  const code = filePath && el.querySelector('.jsonl-tool-summary code');
  if (code) code.dataset.fileRef = line > 0 ? `${filePath}:${line}` : filePath;
  return el;
}

const toolRenderers = {
  Read(input) {
    const path = input.file_path || '';
    let range = '';
    if (input.offset || input.limit) {
      const start = input.offset || 0;
      range = input.limit ? `:${start}-${start + input.limit}` : `:${start}`;
    }
    return markFileRef(toolBlock('var(--c-quiet-64d)', 'Read', '<code>' + escapeHtml(shortPath(path) + range) + '</code>', null),
      path, input.offset);
  },

  Edit(input) {
    const path = input.file_path || '';
    let content = null;
    if (input.old_string != null && input.new_string != null) {
      const diff = document.createElement('pre');
      diff.className = 'jsonl-tool-diff';
      let html = '';
      for (const line of input.old_string.split('\n')) {
        html += '<span class="jsonl-diff-del">- ' + escapeHtml(line) + '</span>\n';
      }
      for (const line of input.new_string.split('\n')) {
        html += '<span class="jsonl-diff-add">+ ' + escapeHtml(line) + '</span>\n';
      }
      diff.innerHTML = html;
      content = diff;
    }
    return markFileRef(toolBlock('var(--c-waiting-76)', 'Edit', '<code>' + escapeHtml(shortPath(path)) + '</code>', content), path);
  },

  Write(input) {
    const path = input.file_path || '';
    const lines = (input.content || '').split('\n').length;
    const detail = '<code>' + escapeHtml(shortPath(path)) + '</code> <span class="jsonl-tool-detail">' + lines + ' lines</span>';
    let content = null;
    if (input.content) {
      content = makeCollapsible('jsonl-tool-result', 'Content', input.content, true);
    }
    return markFileRef(toolBlock('var(--c-running-73)', 'Write', detail, content), path);
  },

  Bash(input) {
    const cmd = input.command || '';
    const pre = document.createElement('pre');
    pre.className = 'jsonl-tool-cmd-block';
    pre.textContent = cmd;
    return toolBlock('var(--c-busy-78)', 'Bash', null, historyCodeBox(pre));
  },

  Grep(input) {
    const pattern = input.pattern || '';
    const path = input.path || '';
    const sp = path ? shortPath(path) : '';
    const summary = '<code>' + escapeHtml(pattern) + (sp ? ' in ' + escapeHtml(sp) : '') + '</code>';
    return toolBlock('var(--c-violet-74)', 'Grep', summary, null);
  },

  Glob(input) {
    const pattern = input.pattern || '';
    return toolBlock('var(--c-violet-74)', 'Glob', '<code>' + escapeHtml(pattern) + '</code>', null);
  },

  Agent(input) {
    const desc = input.description || '';
    const type = input.subagent_type || '';
    const summary = (type ? '<span class="jsonl-tool-detail">' + escapeHtml(type) + '</span> ' : '')
      + escapeHtml(desc);
    return toolBlock('var(--c-waiting-77)', 'Agent', summary, null);
  },
};

// Render a local command (! prefix) as a tool block
function renderLocalCommand({ cmd, output }) {
  const pre = document.createElement('pre');
  pre.className = 'jsonl-tool-cmd-block';
  pre.textContent = cmd;

  const el = toolBlock('var(--c-busy-78)', 'Bash', '<span class="jsonl-tool-detail">local</span>', historyCodeBox(pre));

  if (output) {
    let contentEl = el.querySelector('.jsonl-tool-content');
    if (!contentEl) {
      contentEl = document.createElement('div');
      contentEl.className = 'jsonl-tool-content';
      el.appendChild(contentEl);
    }
    contentEl.appendChild(makeInlineContent('jsonl-tool-result', output));
  }

  return el;
}

// Merge consecutive local command entries (separate JSONL entries for caveat, bash-input, stdout/stderr)
function mergeLocalCommandEntries(entries) {
  const result = [];
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i];
    const text = getEntryText(entry);

    // Look for a local-command-caveat or bash-input entry
    if (text && (/<local-command-caveat>/.test(text) || /<bash-input>/.test(text))) {
      // Gather consecutive entries that are part of this local command
      let combined = '';
      const start = i;
      while (i < entries.length) {
        const t = getEntryText(entries[i]);
        if (!t) break;
        // Stop if we hit a non-local-command entry (no XML tags we recognize)
        if (i > start && !/<bash-input>|<bash-stdout>|<bash-stderr>|<local-command-caveat>/.test(t)) break;
        combined += t + '\n';
        i++;
        // Stop after we've seen stdout or stderr (end of command)
        if (/<\/bash-stdout>|<\/bash-stderr>/.test(t)) break;
      }

      const inputMatch = combined.match(/<bash-input>([\s\S]*?)<\/bash-input>/);
      if (inputMatch) {
        const cmd = inputMatch[1].trim();
        const stdoutMatch = combined.match(/<bash-stdout>([\s\S]*?)<\/bash-stdout>/);
        const stderrMatch = combined.match(/<bash-stderr>([\s\S]*?)<\/bash-stderr>/);
        const stdout = stdoutMatch ? stdoutMatch[1].trim() : '';
        const stderr = stderrMatch ? stderrMatch[1].trim() : '';
        const output = [stdout, stderr].filter(Boolean).join('\n');
        // Create a synthetic entry
        const parts = entries.slice(start, i);
        const { timestamp } = parts.find((e) => /<bash-input>/.test(getEntryText(e) || ''));
        result.push({ _localCmd: { cmd, output }, type: 'local-command', timestamp, uuids: parts.map((e) => e.uuid) });
      } else {
        // Couldn't parse, keep original entries
        for (let j = start; j < i; j++) result.push(entries[j]);
      }
    } else {
      result.push(entry);
      i++;
    }
  }
  return result;
}

function getEntryText(entry) {
  if (!entry) return null;
  const content = entry.message?.content || entry.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  }
  return null;
}

// Merge local command blocks within a single entry's text blocks
function mergeLocalCommandBlocks(blocks) {
  // Check if any text block contains <bash-input>
  const hasLocalCmd = blocks.some(b => b.type === 'text' && b.text && /<bash-input>/.test(b.text));
  if (!hasLocalCmd) return blocks;

  // Concatenate all text blocks to find the full command structure
  let combined = '';
  for (const b of blocks) {
    if (b.type === 'text' && b.text) combined += b.text + '\n';
  }

  const inputMatch = combined.match(/<bash-input>([\s\S]*?)<\/bash-input>/);
  if (!inputMatch) return blocks;

  const cmd = inputMatch[1].trim();
  const stdoutMatch = combined.match(/<bash-stdout>([\s\S]*?)<\/bash-stdout>/);
  const stderrMatch = combined.match(/<bash-stderr>([\s\S]*?)<\/bash-stderr>/);
  const stdout = stdoutMatch ? stdoutMatch[1].trim() : '';
  const stderr = stderrMatch ? stderrMatch[1].trim() : '';
  const output = [stdout, stderr].filter(Boolean).join('\n');

  // Replace all text blocks with a single merged one
  const merged = { type: 'text', text: combined, _localCmd: { cmd, output } };
  const result = [];
  let replacedText = false;
  for (const b of blocks) {
    if (b.type === 'text') {
      if (!replacedText) {
        result.push(merged);
        replacedText = true;
      }
      // skip other text blocks
    } else {
      result.push(b);
    }
  }
  return result;
}

// Render a tool result into a container, handling images, text, and mixed content
function renderToolResult(resultData, container, toolName) {
  // Try to extract image data from the result
  const images = extractImages(resultData);
  const textParts = extractResultText(resultData);

  if (textParts) {
    const el = makeInlineContent('jsonl-tool-result', textParts);
    el.firstElementChild.dataset.from = toolName;
    container.appendChild(el);
  }
  for (const img of images) {
    const imgEl = document.createElement('img');
    imgEl.className = 'jsonl-tool-screenshot';
    imgEl.src = img.src;
    if (img.alt) imgEl.alt = img.alt;
    imgEl.onclick = () => showFullscreenImage(img.src);
    container.appendChild(imgEl);
  }
}

function extractImages(data) {
  const images = [];
  if (!data) return images;

  // String result — may contain JSON with image data
  if (typeof data === 'string') {
    // Look for {"type":"image","source":... } JSON in the string
    const imgMatches = data.matchAll(/\{"type"\s*:\s*"image"\s*,\s*"source"\s*:\s*\{[^}]*"data"\s*:\s*"([^"]+)"[^}]*\}/g);
    for (const m of imgMatches) {
      const base64 = m[1];
      // Detect media type from the JSON or default to jpeg
      const mediaMatch = m[0].match(/"media_type"\s*:\s*"([^"]+)"/);
      const mediaType = mediaMatch ? mediaMatch[1] : 'image/jpeg';
      images.push({ src: `data:${mediaType};base64,${base64}` });
    }
    return images;
  }

  // Array of content blocks
  if (Array.isArray(data)) {
    for (const block of data) {
      if (block.type === 'image' && block.source?.data) {
        const mediaType = block.source.media_type || 'image/jpeg';
        images.push({ src: `data:${mediaType};base64,${block.source.data}` });
      }
    }
  }
  return images;
}

function extractResultText(data) {
  if (!data) return null;
  if (typeof data === 'string') {
    // Strip the image JSON blobs from the display text
    const cleaned = data.replace(/\{"type"\s*:\s*"image"\s*,\s*"source"\s*:\s*\{[^}]*\}\s*\}/g, '')
      .replace(/^\s*\n/, '').trimEnd(); // the first line keeps its indent, like the others
    return cleaned || null;
  }
  if (Array.isArray(data)) {
    const texts = data.filter(b => b.type === 'text' || b.text).map(b => b.text || JSON.stringify(b));
    return texts.length ? texts.join('\n') : null;
  }
  return JSON.stringify(data, null, 2);
}

/**
 * Format a transcript timestamp for display.
 *
 * Every line in a .jsonl carries an ISO `timestamp`, so nothing needs storing —
 * it only needed rendering. The previous version used toLocaleTimeString(),
 * which drops the date; in a session spanning weeks (this repo has one running
 * since 22 Aug) "15:42" is ambiguous across every day it covers.
 *
 * Same-day entries stay bare so the common case is uncluttered; anything older
 * carries the date, and the year only when it is not the current one.
 */
function formatEntryTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';

  const now = new Date();
  const sameDay = d.getDate() === now.getDate()
    && d.getMonth() === now.getMonth()
    && d.getFullYear() === now.getFullYear();
  if (sameDay) return entryTimeFormat('today', { hour: 'numeric', minute: 'numeric', second: 'numeric' }).format(d);

  const time = entryTimeFormat('time', { hour: '2-digit', minute: '2-digit' }).format(d);
  const date = d.getFullYear() === now.getFullYear()
    ? entryTimeFormat('day', { day: 'numeric', month: 'short' }).format(d)
    : entryTimeFormat('year', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  return `${date} ${time}`;
}

// Made once: toLocaleString() and its kind make a formatter at every call, and
// a long history asks for tens of thousands of times. Dropped when a history
// opens, for a computer that has changed its time zone.
let entryTimeFormats = {};
function entryTimeFormat(name, options) {
  return entryTimeFormats[name] || (entryTimeFormats[name] = new Intl.DateTimeFormat([], options));
}

/** Full instant plus how long ago, for the hover title. */
function formatEntryTimeTitle(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  let ago;
  if (mins < 0) ago = 'in the future';          // clock skew across machines
  else if (mins < 1) ago = 'just now';
  else if (mins < 60) ago = plural(mins, 'min');
  else if (mins < 60 * 24) ago = plural(Math.round(mins / 60), 'hour');
  else ago = plural(Math.round(mins / (60 * 24)), 'day');
  const full = entryTimeFormat('full', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  return `${full.format(d)} — ${ago}`;
}

/** The timestamp chip shown on a message. Its title comes with the pointer (history-read.js). */
function buildTimeChip(ts) {
  const text = formatEntryTime(ts);
  if (!text) return null;
  const el = document.createElement('span');
  el.className = 'jsonl-ts jsonl-ts-msg';
  el.textContent = text;
  return el;
}

/** results: historyResults (history-page.js). agentsOf: which agents a tool_use block started (history-agents.js). */
function renderJsonlEntry(entry, results, agentsOf) {
  // Synthetic local command entry from mergeLocalCommandEntries
  if (entry._localCmd) {
    const div = document.createElement('div');
    div.className = 'jsonl-entry jsonl-user';
    const time = buildTimeChip(entry.timestamp);
    if (time) div.append(time);
    div.append(renderLocalCommand(entry._localCmd));
    return div;
  }

  const ts = entry.timestamp;

  // --- custom-title ---
  if (entry.type === 'custom-title') {
    const div = document.createElement('div');
    div.className = 'jsonl-entry jsonl-meta-entry';
    div.innerHTML = '<span class="jsonl-meta-icon">T</span> Title set: <strong>' + escapeHtml(entry.customTitle || '') + '</strong>';
    return div;
  }

  // --- system entries ---
  if (entry.type === 'system') {
    const timeStr = formatEntryTime(ts);
    const div = document.createElement('div');
    div.className = 'jsonl-entry jsonl-meta-entry';
    if (entry.subtype === 'turn_duration') {
      div.innerHTML = '<span class="jsonl-meta-icon">&#9201;</span> Turn duration: <strong>' + formatDuration(entry.durationMs) + '</strong>'
        + (timeStr ? ' <span class="jsonl-ts">' + timeStr + '</span>' : '');
    } else if (entry.subtype === 'local_command') {
      const cmdMatch = (entry.content || '').match(/<command-name>(.*?)<\/command-name>/);
      const cmd = cmdMatch ? cmdMatch[1] : entry.content || 'unknown';
      div.innerHTML = '<span class="jsonl-meta-icon">$</span> Command: <code class="jsonl-inline-code">' + escapeHtml(cmd) + '</code>'
        + (timeStr ? ' <span class="jsonl-ts">' + timeStr + '</span>' : '');
    } else {
      return null;
    }
    return div;
  }

  // --- progress entries ---
  if (entry.type === 'progress') {
    const data = entry.data;
    if (!data || typeof data !== 'object') return null;
    const dt = data.type;
    if (dt === 'bash_progress') {
      const div = document.createElement('div');
      div.className = 'jsonl-entry jsonl-meta-entry';
      const elapsed = data.elapsedTimeSeconds ? ` (${data.elapsedTimeSeconds}s, ${data.totalLines || 0} lines)` : '';
      div.innerHTML = '<span class="jsonl-meta-icon">&#9658;</span> Bash output' + escapeHtml(elapsed);
      if (data.output || data.fullOutput) {
        const output = data.fullOutput || data.output || '';
        div.appendChild(makeCollapsible('jsonl-tool-result', 'Output', output, true));
      }
      return div;
    }
    // Skip noisy progress types
    return null;
  }

  // --- user / assistant messages ---
  let role = null;
  let contentBlocks = null;

  if (entry.type === 'user' || (entry.type === 'message' && entry.role === 'user')) {
    role = 'user';
    contentBlocks = entry.message?.content || entry.content;
  } else if (entry.type === 'assistant' || (entry.type === 'message' && entry.role === 'assistant')) {
    role = 'assistant';
    contentBlocks = entry.message?.content || entry.content;
  } else {
    return null;
  }

  if (!contentBlocks) return null;
  if (typeof contentBlocks === 'string') {
    contentBlocks = [{ type: 'text', text: contentBlocks }];
  }
  if (!Array.isArray(contentBlocks)) return null;

  // Detect local command execution across multiple text blocks and merge
  contentBlocks = mergeLocalCommandBlocks(contentBlocks);

  // User messages that are purely tool results get assistant styling
  const isToolResultOnly = role === 'user' && Array.isArray(contentBlocks) &&
    contentBlocks.every(b => b.type === 'tool_result');
  const visualRole = isToolResultOnly ? 'assistant' : role;

  const div = document.createElement('div');
  div.className = 'jsonl-entry ' + (visualRole === 'user' ? 'jsonl-user' : 'jsonl-assistant');
  if (entry.uuid) div.dataset.uuid = entry.uuid; // a search result names its message by it
  // A relative name in this message was written from here.
  if (entry.cwd) div.dataset.cwd = entry.cwd;

  // Messages carried no timestamp at all before this — only turn-duration and
  // local-command rows did. "When did this reply come in" was the one question
  // the transcript could not answer, despite every line carrying the instant.
  // It goes in front once there is something to show.
  const timeChip = buildTimeChip(ts);
  let hasText = false;

  for (const block of contentBlocks) {
    if (block.type === 'thinking' && block.thinking) {
      div.appendChild(makeCollapsible('jsonl-thinking', 'Thinking', block.thinking, false));
    } else if (block.type === 'text' && block.text && block.text.trim()) {
      // Render merged local command as a tool block
      if (block._localCmd) {
        div.appendChild(renderLocalCommand(block._localCmd));
        continue;
      }
      // Render [Image: source: /path] as an inline image if the entire block is just that
      const imgMatch = block.text.trim().match(/^\[Image:\s*source:\s*([^\]]+)\]$/);
      // A path that is not on this computer gives no URL and stays readable text.
      const imgUrl = imgMatch && localImageUrl(imgMatch[1]);
      if (imgUrl) {
        const imgEl = document.createElement('img');
        imgEl.className = 'jsonl-tool-screenshot jsonl-clickable-img';
        imgEl.src = imgUrl;
        imgEl.onclick = () => showFullscreenImage(imgEl.src);
        div.appendChild(imgEl);
        continue;
      }
      const textEl = document.createElement('div');
      textEl.className = 'jsonl-text';
      textEl.innerHTML = renderJsonlText(block.text.trim());
      window.renderDiagrams?.(textEl, { fixedHeight: true });
      // A slice (history-page.js) cuts off what is wider than it, so a wide table scrolls by itself.
      for (const table of textEl.querySelectorAll('table')) {
        const box = document.createElement('div');
        box.className = 'jsonl-table';
        table.replaceWith(box);
        box.append(table);
      }
      hasText = true;
      div.appendChild(textEl);
    } else if (block.type === 'tool_use') {
      const toolEl = renderToolUse(block);
      if (block.id) toolEl.dataset.toolUseId = block.id; // for history-seek.js
      const agentLinks = agentsOf && historyAgents.links(agentsOf(block));
      if (agentLinks) toolEl.querySelector('.jsonl-tool-header').after(agentLinks);
      // Attach matched tool result into the tool block's content area
      if (results.has(block)) {
        const resultData = results.of(block);
        let contentEl = toolEl.querySelector('.jsonl-tool-content');
        if (!contentEl) {
          contentEl = document.createElement('div');
          contentEl.className = 'jsonl-tool-content';
          toolEl.appendChild(contentEl);
        }
        renderToolResult(resultData, contentEl, block.name);
        results.joined(block);
      }
      div.appendChild(toolEl);
    } else if (block.type === 'tool_result') {
      if (results.shownWithCall(block)) continue;
      const resultContent = block.content || block.output || '';
      const resultEl = makeCollapsible('jsonl-tool-result', 'Tool result', resultContent, false);
      const [header, pre] = resultEl.children;
      header.textContent += ` (${historySize(pre.textContent).label})`;
      results.shownAlone(block, resultEl);
      div.appendChild(resultEl);
    }
  }

  // Skip entries with no visible content
  if (!div.children.length) return null;
  if (hasText) div.prepend(historyCopyButton('Copy message'));
  if (timeChip) div.prepend(timeChip);
  if (hasText) HistoryMarks.dress(div, entry);

  return div;
}

// ── Files opened from a message ─────────────────────────────────────

let jsonlSessionId = null;
let jsonlRefs = null;
let jsonlDrawer = null; // { el, panel }
let jsonlNoticeTimer = null;

/** A read-only viewer over the right side of the messages. */
function openInJsonlDrawer(target) {
  if (!jsonlDrawer) {
    const el = document.createElement('div');
    el.id = 'jsonl-file-drawer';
    jsonlViewer.appendChild(el);
    const panel = new ViewerPanel(el, {
      language: 'auto', storageKey: 'markdownPreviewMode',
      onClose: closeJsonlDrawer,
      fileMenu: (anchor, before) => window.FileMenu.showFileMenu(jsonlDrawer.panel.filePath, { anchor }, { before }),
      linkContext: () => ({ sessionId: jsonlSessionId }),
    });
    jsonlDrawer = { el, panel };
  }
  jsonlDrawer.el.style.display = 'flex';
  window.RecentFiles.note(jsonlSessionId, target.filePath);
  window.addEventListener('keydown', onJsonlDrawerKey, true);
  return jsonlDrawer.panel.openLinked(target);
}

function closeJsonlDrawer() {
  if (!jsonlDrawer || jsonlDrawer.el.style.display === 'none') return;
  window.removeEventListener('keydown', onJsonlDrawerKey, true);
  jsonlDrawer.panel.destroy();
  jsonlDrawer.el.style.display = 'none';
}

// Taken on the window before anything behind the drawer, and only while the
// keys are the message viewer's: a dialog, a menu, the find bar and a terminal
// keep their own Escape.
function onJsonlDrawerKey(event) {
  if (event.key !== 'Escape' || jsonlViewer.style.display === 'none') return;
  if (event.target !== document.body && !jsonlViewer.contains(event.target)) return;
  if (event.target?.closest?.('.terminal-search-bar')) return;
  event.preventDefault();
  event.stopPropagation();
  closeJsonlDrawer();
}

function showJsonlNotice(message) {
  let line = document.getElementById('jsonl-viewer-notice');
  if (!line) {
    line = document.createElement('span');
    line.id = 'jsonl-viewer-notice';
    line.setAttribute('role', 'status');
    document.getElementById('jsonl-viewer-header').appendChild(line);
  }
  line.textContent = message;
  clearTimeout(jsonlNoticeTimer);
  jsonlNoticeTimer = setTimeout(() => { line.textContent = ''; }, 6000);
}

function watchJsonlReferences() {
  jsonlRefs ||= window.FileRefs?.attach(jsonlViewerBody, {
    getContext: (element) => {
      let node = element;
      while (node && node !== jsonlViewerBody && !node.dataset.cwd) node = node.parentNode;
      return { sessionId: jsonlSessionId, ...(node?.dataset.cwd ? { cwd: node.dataset.cwd } : {}) };
    },
    anchorScope: element => element.closest('.jsonl-entry') || jsonlViewerBody,
    open: target => window.FileMenu?.openedOutside(target.filePath) || openInJsonlDrawer(target),
    notice: showJsonlNotice,
  });
  return jsonlRefs;
}

/** What a slice of the history gets on top before it is shown (history-page.js). */
function dressHistorySlice(slice) {
  // Headings are found inside their own message; only its text has Markdown.
  for (const el of slice.children) window.FileRefs?.markHeadings(el);
  window.decorateRendered?.(slice);
  for (const frame of slice.querySelectorAll?.('.jsonl-text .code-block') || []) window.RunCommand?.addButton(frame);
  watchJsonlReferences()?.add(slice);
}

let historyRequest = 0;

// Who goes on typing in a session has gone on too: what comes then would take the keyboard in the middle of a word.
let typedInTerminals = 0;
if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.matches?.('.xterm-helper-textarea')) typedInTerminals++;
}, true);

/** What the window shows, and what was typed in it. When it has changed by the time a history is read, the user has moved on. Also for the Agents page. */
function historyScreen() {
  const views = [...document.querySelectorAll('#main > *')].map((el) => el.id + el.style.display);
  return [activeSessionId, document.getElementById('terminals').className, typedInTerminals, ...views].join();
}

let historySessionId = null; // the session whose messages the view holds

/** at: { uuid, find } of a search result, to open the history there. */
async function showJsonlViewer(session, at = null) {
  globalThis.takeViewTurn?.(); // a session that opens late stays behind this
  const mine = ++historyRequest, before = historyScreen();
  const read = (end, size) => window.api.readSessionJsonl(session.sessionId, end, size);
  // Far from the end it opens there, and what is in between is not read.
  const place = at ? at.uuid : HistoryLeft.uuidOf(session.sessionId);
  const [result, agents, useMarks] = await Promise.all([
    place ? window.api.readSessionPlace(session.sessionId, { uuid: place }) : read(),
    window.api.listSessionAgents(session.sessionId).catch(() => []),
    HistoryMarks.load(session.sessionId),
  ]);
  if (mine !== historyRequest || historyScreen() !== before) return;
  window.AgentsPage?.leave();
  enterHistory(session, agents, useMarks);
  jsonlViewerTitle.textContent = SessionChains.titleOf(session) || session.sessionId;
  jsonlViewerSessionId.textContent = session.sessionId;
  writeHistory(result, agents, read, session);
  if (historyPage?.behind) {
    await historyPage.later.begin();
    if (mine !== historyRequest) return;
  }
  // The search has all of the transcript loaded (historyFind.needs), so the page that holds the message too.
  if (at && historyPage) historyFind.openAt(at);
  else HistoryLeft.goBack(session.sessionId);
  if (!at) jsonlViewerBody.focus({ preventScroll: true }); // the arrows scroll it, and its links are next
}

/** The view comes on screen for this session, with nothing in it yet. Also for the Agents page (agents-page.js). */
function enterHistory(session, agents, useMarks) {
  hideAllViewers();
  // The page of a project is none of those. Its strip and its pane stay beside the messages.
  if (typeof projectViewer !== 'undefined' && projectViewer) projectViewer.style.display = 'none';
  globalThis.showWindowTitle?.(); // it had the name of the project
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  jsonlViewer.style.display = 'flex';
  closeJsonlDrawer();
  jsonlSessionId = session.sessionId;
  jsonlRefs?.clear();   // not for an agent's page: Back shows this one again

  historyFind.reset();
  historySeek.reset();
  HistoryLeft.reset();
  historyAgents.start(session.sessionId, agents);
  useMarks();
  historySessionId = session.sessionId;
  window.SessionLabels?.showInHistory(session);
}

let historyPage = null; // the page that is shown (history-page.js), or null
let historyFarRequest = 0;
const HISTORY_FAR_BYTES = 2 * 1024 * 1024; // with more than this in front, a place in it is read by itself

/**
 * Shows the part of a long conversation around a place that has not been read: { uuid }, { call }, { first: true },
 * or null for its end. Answers whether the place may be on the page now; not when it is better reached by reading on.
 */
async function showHistoryPlace(page, place) {
  if (page !== historyPage || !page.goFar || (place && !page.isFar())) return false;
  return page.goFar(place);
}

/**
 * result: { entries, start } or { error }, the last page of a session or of one of its agents.
 * read(before, size) gives the page in front of the byte `before`; start 0 means there is none.
 * part: the session, whose earlier parts can be put above it (history-parts.js).
 */
function writeHistory(result, agents, read, part = null) {
  historyPage = null;
  const body = jsonlViewerBody;
  body.onscroll = () => { if (historyPage) historyPage.readOn(); HistoryLeft.scrolled(); };
  if (result.error) {
    body.innerHTML = '<div class="plans-empty">The messages could not be read: ' + escapeHtml(result.error) + '</div>';
    return;
  }
  entryTimeFormats = {};

  const loose = new Map(), facts = new Map(), replies = new Map(); // what the parts that are shown still wait for
  let below = []; // the beginning of a local command at the lower edge of a place: its output is read next
  let held = []; // entries at the edge that may belong to a local command begun on the page before
  let start, size, entries, results, agentsOf;
  /** What is rendered from here on: this page, which goes in front of what is shown. */
  function take(part) {
    start = part.start || 0;
    size = part.size;
    let raw = (part.entries || []).concat(held);
    held = [];
    if (start > 0) {
      const first = raw.findIndex(e => !/<bash-input>|<bash-stdout>|<bash-stderr>/.test(getEntryText(e) || ''));
      held = raw.slice(0, first === -1 ? raw.length : first);
      raw = raw.slice(held.length);
    }
    // Merge consecutive local command entries (caveat + bash-input + stdout/stderr)
    entries = mergeLocalCommandEntries(raw);
    results = historyResults(entries, loose);
    agentsOf = agents && agents.length ? historyAgentLookup(agents, entries, facts) : null;
    return { total: entries.length, more: start > 0 };
  }

  if (result.end !== undefined) {
    const shown = result.entries.slice(0, historyCommandBegun(result.entries));
    below = result.entries.slice(shown.length);
    result = { ...result, entries: shown };
  }
  const { total, more } = take(result);
  let reader = createHistoryReader({ replies });
  let toStart = false;
  const earlierRow = (isMore) => (isMore ? buildJsonlEarlierRow(async () => {
    if (await showHistoryPlace(page, { first: true })) { historyPage.whenBegun(() => { body.scrollTop = 0; body.focus({ preventScroll: true }); }); return; }
    toStart = true;
    page.readOn();
  }) : null);
  let row = earlierRow(more);
  const page = historyPage = createHistoryPage({
    total, more, head: row, behind: result.end !== undefined,
    render: (i) => entries[i] && reader.take(entries[i], renderJsonlEntry(entries[i], results, agentsOf), results),
    dress: dressHistorySlice,
    isTall: () => !page.el.isConnected || page.el.offsetHeight > 2 * body.clientHeight,
    beforeAdd: () => {
      if (!page.el.isConnected || !page.count || body.scrollTop >= 1) return null;
      // Nothing to scroll yet: the newest message stays in view.
      if (body.scrollHeight <= body.clientHeight) return () => { body.scrollTop = body.scrollHeight; };
      // The browser keeps the view still when something is added above it, but not at the very top.
      body.scrollTop = 1;
      return null;
    },
    earlier: async () => {
      try {
        const part = await read(start, size);
        if (part.error) throw new Error(part.error);
        return take(part);
      } catch (err) {
        page.failed = err.message;
        return take({ entries: [] });
      }
    },
    near: () => page.el.isConnected && body.clientHeight > 0 && body.scrollTop < body.clientHeight,
    all: () => toStart || historyFind.needs(page) || historySeek.needs(page) || HistoryLeft.needs(page) || historyJump.needs(page) || HistoryMarks.needs(page),
    written: () => { historyJump.written(page); historyFind.grown(page); },
  });
  if (result.end === undefined) page.newest = result.entries.findLast((entry) => entry?.uuid)?.uuid; // where page-refresh.js goes on
  page.parts = [];   // the earlier sessions above this one, the first one first
  const whole = part, ownAgents = agents || []; // showPart() goes on with those of an earlier session
  if (page.behind) createHistoryLater({
    page, end: result.end, first: entries, held: below, loose, facts, replies, follow: reader.follow, agents: () => ownAgents,
    read: (from) => window.api.readSessionOn(whole.sessionId, from, result.upTo),
    all: () => historyPage === page && (historyFind.needs(page) || historyJump.needs(page, true) || HistoryMarks.needs(page)),
    written: () => { historyJump.written(page); historyFind.grown(page); },
  });
  // Not for an agent, nor once the messages of an earlier session stand above: start is about that one then.
  page.isFar = () => !!part && part === whole && (page.behind || start > HISTORY_FAR_BYTES);
  if (part) page.goFar = async (place) => {
    const request = ++historyFarRequest;
    let got;
    try { got = await (place ? window.api.readSessionPlace(whole.sessionId, place) : window.api.readSessionJsonl(whole.sessionId)); } catch (err) { got = { error: err.message }; }
    // Of two that are looked for at once the later one is wanted.
    if (historyPage !== page || request !== historyFarRequest || (got.error && place)) return false; // reading on says what is wrong
    if (place && got.end === undefined && (got.missing || !page.behind)) return false;
    page.stop();
    closeHistoryPanels();
    jsonlRefs?.clear();
    const readWhole = (end, size) => window.api.readSessionJsonl(whole.sessionId, end, size);
    writeHistory(got, ownAgents, readWhole, whole);
    const next = historyPage;
    if (next?.behind) await next.later.begin();
    if (historyPage !== next) return false; // the reader went elsewhere
    historyFind.again();
    return true;
  };

  /** Puts the messages of an earlier part above all others. Answers what went wrong, or nothing. */
  async function showPart(session) {
    const readPart = (end, size) => window.api.readSessionJsonl(session.sessionId, end, size);
    let got, itsAgents;
    try {
      [got, itsAgents] = await Promise.all([readPart(), window.api.listSessionAgents(session.sessionId).catch(() => [])]);
    } catch (err) { got = { error: err.message }; }
    if (got.error) return got.error;
    if (!page.el.isConnected) return undefined; // the reader went elsewhere
    const of = { sessionId: session.sessionId, list: itsAgents };
    agents = itsAgents.map((agent) => ({ ...agent, of }));
    read = readPart;
    part = session;
    loose.clear();
    facts.clear();
    reader = createHistoryReader({ replies });
    toStart = false;
    page.parts.unshift(session.sessionId);
    const taken = take(got);
    row = earlierRow(taken.more);
    page.goOn(taken, row);
    page.whenBegun(atBeginning);
    historyFind.again();
    return undefined;
  }

  body.replaceChildren(page.el);
  page.start();
  // Scroll to the bottom so the most recent messages are visible
  body.scrollTop = body.scrollHeight;
  const atBeginning = () => {
    if (page.failed) {
      tellIn(row.querySelector('.jsonl-earlier-text'), 'Earlier messages could not be loaded. ' + page.failed);
      row.querySelector('.jsonl-earlier-start').remove();
      if (toStart) historySay(`Earlier messages could not be loaded. ${page.failed}`); // the row is far above the reader
      row.className += ' failed';
      return;
    }
    if (row) row.remove();
    const firstDay = reader.firstDay();
    if (firstDay && page.count) {
      const short = body.scrollHeight <= body.clientHeight;
      page.el.prepend(firstDay);
      if (short) body.scrollTop = body.scrollHeight; // the newest message stays in view
    }
    if (!page.count && !page.behind) page.el.innerHTML = '<div class="plans-empty">This session has no messages yet.</div>';
    const before = historyParts.before(part);
    if (before) {
      const short = body.scrollHeight <= body.clientHeight;
      page.el.prepend(historyParts.line(before, () => showPart(before.session)));
      if (short) body.scrollTop = body.scrollHeight;
    }
    if (toStart && page.count && page.el.isConnected) body.scrollTop = 0;
    historyFind.grown(page); // the line of the first day has a text too
  };
  page.whenBegun(atBeginning);
}

/** The row at the top of the view while there are earlier messages. */
function buildJsonlEarlierRow(goToStart) {
  const row = document.createElement('div');
  row.className = 'jsonl-earlier';
  const text = document.createElement('span');
  text.className = 'jsonl-earlier-text';
  const button = document.createElement('button');
  button.className = 'jsonl-earlier-start';
  button.textContent = 'Go to the first message';
  button.onclick = () => {
    button.disabled = true;
    button.textContent = 'Loading earlier messages\u2026';
    goToStart();
  };
  row.appendChild(text);
  row.appendChild(button);
  return row;
}

function showFullscreenImage(src) {
  const overlay = document.createElement('div');
  overlay.className = 'jsonl-screenshot-fullscreen';
  const fullImg = document.createElement('img');
  fullImg.src = src;
  fullImg.alt = '';
  overlay.appendChild(fullImg);
  overlay.setAttribute('aria-label', 'Picture. Escape closes it');
  overlay.tabIndex = -1;
  const close = () => { overlay.remove(); keys.release(); };
  overlay.onclick = close;
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation(); // nothing pressed here is a shortcut of the page
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  document.body.appendChild(overlay);
  const keys = holdDialogKeys(overlay, { box: overlay }); // dialog-keys.js
  overlay.focus({ preventScroll: true });
}

// Pure date helpers, exported for tests. The file touches no DOM at load time,
// so it can be required directly.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { formatEntryTime, formatEntryTimeTitle };
}
