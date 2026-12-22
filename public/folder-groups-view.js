// The groups of folders (folder-groups.js) on the page: their header in the
// Sessions list and the Projects tab, its menu, and the box behind "Group…" in
// the menu of a folder.
//
// Names are the user's own text, and go in through textContent.
//
// Depends on globals when it draws: FolderGroups, SessionState, stateForId and
// sessionSignals (signals-client.js), isSessionRunning, listedFolderName
// (sidebar.js), SidebarMenu, PICONS, projectSessionsAll, showContextMenu,
// showPromptDialog (projects-view.js), pressable (press-keys.js), holdDialogKeys
// (dialog-keys.js), stampHtml (stamp-html.js), ProjectStars (project-stars.js).
const FolderGroupsView = (() => {
  // While a search or a filter is on, a group is open: what was found is to be seen.
  // One that is closed by hand then is closed for as long as that lasts.
  const shut = { list: new Set(), projects: new Set() };

  const make = (tag, className, text = '') => {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  };

  /** Its direction is its own: one from right to left is cut at its end too, not at its beginning. */
  function nameOf(group) {
    const el = make('span', 'folder-group-name', group.name);
    el.dir = 'auto';
    return el;
  }

  /** sessions: [[id, state]] of the group. An alarm is counted once, as what it is and not as running too. */
  function countOf(sessions) {
    const count = { error: 0, attention: 0, runs: 0 };
    for (const [id, state] of sessions) {
      if (SessionState.isAlarm(state)) count[state]++;
      else if (isSessionRunning(id) || sessionSignals.get(id)?.live) count.runs++;
    }
    return count;
  }

  function countText({ error, attention, runs }) {
    return [error && SessionState.alarmText('error', error), attention && SessionState.alarmText('attention', attention), runs && `${runs} running`].filter(Boolean).join(', ');
  }

  function buildCounts(count) {
    const counts = make('span', 'folder-group-counts');
    counts.title = countText(count);
    for (const [state, sign] of [['error', '▲'], ['attention', '◆']]) {
      if (count[state]) counts.append(make('span', 'folder-group-alarm ' + state, `${sign} ${count[state]}`));
    }
    if (count.runs) {
      const runs = make('span', 'folder-group-runs', String(count.runs));
      runs.append(make('span', 'folder-group-word', ' running'));
      counts.append(runs);
    }
    return counts;
  }

  function moreButton() {
    const button = make('button', 'project-more-btn');
    button.type = 'button';
    button.title = 'More actions';
    button.setAttribute('aria-label', button.title);
    stampHtml(button, PICONS.dots(14));
    return button;
  }

  /** place: 'list' or 'projects', the two that show groups. blocks: the elements of its folders. */
  function build(place, group, blocks, { sessions, filtered, what }) {
    const { id, name } = group;
    const box = make('div', 'folder-group');
    box.id = `fg-${place}-${id}`;
    box.dataset.groupId = id;
    const head = make('div', 'folder-group-header');
    head.id = `fgh-${place}-${id}`;
    const count = countOf(sessions);
    const size = `${blocks.length} ${what}${blocks.length === 1 ? '' : 's'}`;
    head.title = `${name}: ${size}`;
    head.setAttribute('aria-label', [`Group ${name}`, size, countText(count)].filter(Boolean).join(', '));
    head.classList.toggle('collapsed', filtered ? shut[place].has(id) : group.folded);
    head.append(make('span', 'arrow', '▼'), nameOf(group), buildCounts(count), moreButton());
    wire(head, place, id);
    const list = make('div', 'folder-group-folders');
    list.id = `fgl-${place}-${id}`;
    list.append(...blocks);
    box.append(head, list);
    return box;
  }

  /** Kept by the header on the page over every render, so they need nothing of one. */
  function wire(head, place, id) {
    head.onclick = (e) => {
      const button = e.target.closest('button');
      if (button) openMenu(id, { anchor: button });
      else toggle(place, id, filteredNow[place]);
    };
    head.oncontextmenu = (e) => { e.preventDefault(); openMenu(id, { x: e.clientX, y: e.clientY }); };
  }

  const filteredNow = { list: false, projects: false };

  function noteFilter(place, filtered) {
    filteredNow[place] = filtered;
    if (!filtered) shut[place].clear();
  }

  const headsOf = (id) => document.querySelectorAll(`[data-group-id="${CSS.escape(id)}"] > .folder-group-header`);

  function toggle(place, id, filtered) {
    const head = document.getElementById(`fgh-${place}-${id}`);
    const folded = !head.classList.contains('collapsed');
    if (filtered) {
      shut[place][folded ? 'add' : 'delete'](id);
      head.classList.toggle('collapsed', folded);
      if (place === 'projects') head.setAttribute('aria-expanded', String(!folded));
    } else showFolded(id, folded);
  }

  /** ids: one or several. */
  function showFolded(ids, folded) {
    for (const head of [ids].flat().flatMap((id) => [...headsOf(id)])) {
      head.classList.toggle('collapsed', folded);
      if (head.hasAttribute('aria-expanded')) head.setAttribute('aria-expanded', String(!folded));
    }
    FolderGroups.fold(ids, folded);
  }

  /** A jump to a session has opened this header (sidebar-layout.js). */
  function opened(head) {
    const id = head.parentElement.dataset.groupId;
    if (!id) return;
    shut.list.delete(id);
    if (!filteredNow.list) showFolded(id, false);
  }

  /** All groups of the Sessions list, for fold-all.js. In one go: main tells every window of each change. */
  function foldAll(folded) {
    const boxes = [...document.querySelectorAll('#sidebar-content .folder-group')];
    if (!boxes.length) return;
    const ids = boxes.map((box) => box.dataset.groupId);
    if (!filteredNow.list) { showFolded(ids, folded); return; }
    for (const id of ids) shut.list[folded ? 'add' : 'delete'](id);
    for (const box of boxes) box.firstElementChild.classList.toggle('collapsed', folded);
  }

  /** The folders of the Sessions list, drawn by `draw`, those of a group under its header. placed: [{ project, closed }] */
  function folderBlocks(placed, draw, { filtered }) {
    noteFilter('list', filtered);
    return FolderGroups.arrange(placed, ({ project }) => project.projectPath, ({ project }) => ProjectStars.has(project.projectPath)).map(({ item, group, items }) => {
      if (item) return draw(item);
      const blocks = items.map(draw);
      const sessions = blocks.flatMap((block) => [...block.getElementsByClassName('session-item')].map((row) => [row.dataset.sessionId, row.dataset.state]));
      const box = build('list', group, blocks, { sessions, filtered, what: 'folder' });
      box.firstElementChild.draggable = true;    // project-drag.js
      return box;
    });
  }

  /** The active projects of the Projects tab. A project is where its own folder is. */
  function projectBlocks(projects, draw, { filtered }) {
    noteFilter('projects', filtered);
    return FolderGroups.arrange(projects, ({ root }) => root, ({ root }) => ProjectStars.has(root)).map(({ item, group, items }) => {
      if (item) return draw(item);
      const sessions = items.flatMap(projectSessionsAll).filter(({ sessionId }) => sessionSignals.has(sessionId) || isSessionRunning(sessionId))
        .map(({ sessionId }) => [sessionId, stateForId(sessionId).state]);
      const box = build('projects', group, items.map(draw), { sessions, filtered, what: 'project' });
      const head = box.firstElementChild;
      pressable(head, { expanded: !head.classList.contains('collapsed') });
      return box;
    });
  }

  /**
   * Before `live` is changed into `next`: each folder that goes into a group or out of one is put
   * there. morphdom orders what one element holds, but fails when it has to fetch the block that
   * comes next out of the element around it. blocks: what matches a folder in them.
   */
  function seat(place, live, next, blocks) {
    const hasGroups = (root) => [...root.children].some((el) => el.matches('.folder-group'));
    if (!hasGroups(live) && !hasGroups(next)) return;
    for (const box of next.querySelectorAll('.folder-group')) {
      if (document.getElementById(box.id)) continue;
      const empty = box.cloneNode(false);
      empty.append(...[...box.children].map((part) => part.cloneNode(false)));
      wire(empty.firstElementChild, place, box.dataset.groupId);
      live.append(empty);
    }
    for (const block of next.querySelectorAll(blocks)) {
      const from = document.getElementById(block.id);
      const to = block.parentElement === next ? live : document.getElementById(block.parentElement.id);
      if (from && from.parentElement !== to) to.append(from);
    }
  }

  // --- The menu of a group, and "Group…" of a folder ---

  function openMenu(id, position) {
    const group = FolderGroups.byId(id);
    if (!group) return;
    showContextMenu([
      { label: 'Rename…', icon: PICONS.pencil(14), onClick: async () => {
        const name = await showPromptDialog({ title: 'Rename the group', label: 'Name', value: group.name, confirm: 'Rename' });
        if (name && name !== group.name) FolderGroups.rename(id, name);
      } },
      { label: 'Dissolve the group', icon: SidebarMenu.DISMISS_ICON, hint: 'the folders stay', onClick: () => FolderGroups.dissolve(id) },
    ], position);
  }

  /** The groups there are, a field for a new one, and a way out of the one it is in. */
  function choose(projectPath) {
    const path = repositoryOf(projectPath);
    const now = FolderGroups.groupOf(path);
    const overlay = make('div', 'add-project-overlay');
    const dialog = make('form', 'add-project-dialog ws-prompt folder-group-dialog');
    dialog.append(make('h3', '', `Group of ${listedFolderName(path)}`));

    const all = FolderGroups.all();
    if (all.length) {
      const list = make('div', 'folder-group-choices');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Groups');
      for (const group of [...all].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
        const button = make('button', 'folder-group-choice');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(group === now));
        button.append(nameOf(group),
          make('span', 'folder-group-size', group === now ? 'it is in here' : `${group.folders.length} folder${group.folders.length === 1 ? '' : 's'}`));
        button.onclick = () => done(group === now ? null : () => FolderGroups.put([path], { id: group.id }));
        list.append(button);
      }
      dialog.append(list);
    }

    const label = make('label', 'new-project-label', 'New group');
    label.htmlFor = 'folder-group-new';
    const line = make('div', 'folder-input-row');
    const input = make('input', '');
    Object.assign(input, { id: 'folder-group-new', type: 'text', maxLength: 60, autocomplete: 'off', spellcheck: false, placeholder: 'Its name' });
    const add = make('button', 'folder-group-add', 'Make it');
    add.type = 'submit';
    line.append(input, add);
    const actions = make('div', 'add-project-actions');
    if (now) {
      const out = make('button', 'add-project-cancel-btn folder-group-out', `Take it out of ${now.name}`);
      out.type = 'button';
      out.onclick = () => done(() => FolderGroups.put([path], null));
      actions.append(out);
    }
    const cancel = make('button', 'add-project-cancel-btn', 'Cancel');
    cancel.type = 'button';
    cancel.onclick = () => done(null);
    actions.append(cancel);
    dialog.append(label, line, actions);

    const enable = () => { add.disabled = !input.value.trim(); };
    enable();
    input.oninput = enable;
    dialog.onsubmit = (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (name) done(() => FolderGroups.put([path], { name }));
    };

    const onKey = (e) => { if (e.key === 'Escape') done(null); };
    function done(run) {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      keys.release();
      run?.();
    }
    document.addEventListener('keydown', onKey);
    overlay.append(dialog);
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    (dialog.querySelector('.folder-group-choice') || input).focus();
  }

  /** One folder was dropped on another, which is in no group: they make one. Without a name nothing happens. */
  async function pair(over, dropped) {
    const names = [over, dropped].map((path) => listedFolderName(repositoryOf(path)));
    const name = await showPromptDialog({ title: `Group ${names.join(' and ')}`, label: 'Name of the group', value: FolderGroups.suggestName(...names), confirm: 'Make the group' });
    if (name) await FolderGroups.put([over, dropped], { name });
  }

  return { folderBlocks, projectBlocks, seat, opened, foldAll, choose, pair };
})();
