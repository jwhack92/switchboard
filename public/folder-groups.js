// Groups of folders with a name of their own: this window's copy of what main
// keeps (../folder-groups.js), which folder is in which, and every change.
// folder-groups-view.js draws them, project-drag.js moves them.
//
// The Sessions list shows them when it goes by folder, inside each of its
// parts: folders with a star first, then the open ones, then the others. With no group
// everything here answers what it was given. Where the list goes by state, or by
// nothing, it shows no groups (list-views.js).
//
// Loaded after worktree-groups.js (samePathKey, repositoryOf, WORKTREE_PATH). Looks up
// when it is called: SidebarMotion, takeProjectOrder (signals-client.js),
// projectsLoadedOnce, refreshSidebar (app.js), showStatusNote (status-note.js).
const FolderGroups = (() => {
  let groups = [];
  let inGroup = new Map();    // samePathKey of a folder -> its group

  /** The group of a folder, or null. A worktree is where its repository is. */
  const groupOf = (path) => (inGroup.size && path && (inGroup.get(samePathKey(repositoryOf(path))) || inGroup.get(samePathKey(path)))) || null;
  const nameOf = (path) => groupOf(path)?.name || '';
  const byId = (id) => groups.find((group) => group.id === id) || null;

  /** Answers whether anything changed. */
  function take(next) {
    if (!Array.isArray(next) || JSON.stringify(next) === JSON.stringify(groups)) return false;
    groups = next;
    inGroup = new Map(groups.flatMap((group) => group.folders.map((path) => [samePathKey(path), group])));
    return true;
  }

  /**
   * Items of a list, in their order, as [{ item }] and [{ group, items }]: a group stands
   * where the first of its folders does. One with a star (hasStar(item)) counts first, then
   * an open one, as they stand in the list.
   */
  function arrange(items, pathOf, hasStar = () => false) {
    if (!groups.length) return items.map((item) => ({ item }));
    const its = new Map(items.map((item) => [item, groupOf(pathOf(item))]));
    const members = new Map();
    for (const [item, group] of its) {
      if (group) members.set(group, [...(members.get(group) || []), item]);
    }
    // A worktree that stands alone has a place of its own in the order, away from the group.
    const first = new Map([...members].map(([group, own]) => [group, own.find(hasStar) || own.find((item) => !item.closed && !WORKTREE_PATH.test(pathOf(item))) || own[0]]));
    return items.flatMap((item) => {
      const group = its.get(item);
      if (!group) return [{ item }];
      return first.get(group) === item ? [{ group, items: members.get(group) }] : [];
    });
  }

  /** What the names of two folders have in common at their beginning: 'shop' for shop-api and shop-web, else ''. */
  function suggestName(a, b) {
    const words = (name) => name.split(/[\\/]/).pop().split(/([-_. ]+)/);
    const [one, two] = [words(a), words(b)];
    let n = 0;
    while (n < Math.min(one.length, two.length) && one[n].toLowerCase() === two[n].toLowerCase()) n++;
    return one.slice(0, n).join('').replace(/[-_. ]+$/, '');
  }

  /**
   * What a drop does at `y` pixels below the top of what it is over: 'before', 'after', 'into' or null.
   *   over      'folder' or 'group'; for a group the pointer is on its header
   *   moves     'folder' or 'group'
   *   together  both are in one group already
   *   folded    the group it is over is closed, so what comes after it is right below the header
   *   sameKind  both open or both closed: the open ones stand above the closed ones, whatever the order
   */
  function dropMark({ y, height, headHeight, over, moves, together = false, folded = false, sameKind = true }) {
    const beside = (mark) => (sameKind ? mark : null);
    const at = y / headHeight;
    if (moves === 'folder' && !together && over === 'folder' && at >= 0.25 && at <= 0.75) return 'into';
    if (moves === 'folder' && over === 'group') {
      if (at < 0.3) return beside('before');
      if (folded && at > 0.7) return beside('after');
      return together ? null : 'into';
    }
    return beside(y > height / 2 ? 'after' : 'before');
  }

  /** Asked for here, so it does not wait for the pointer to leave. */
  function draw() {
    if (typeof projectsLoadedOnce === 'undefined' || !projectsLoadedOnce) return;
    SidebarMotion.letGo();
    refreshSidebar({ reason: 'sessions' });
  }

  /** action: as ../folder-groups.js has them. */
  async function change(action) {
    SidebarMotion.letGo();
    const answer = await window.api.changeFolderGroups(action);
    if (!answer) return null;
    take(answer.groups);
    takeProjectOrder(answer.order);
    draw();
    return answer;
  }

  /** group: { id }, { name } for a new one, or null for none. next: beside what it goes, see there. */
  const put = (folders, group, next) => change({ type: 'place', folders, group, next });

  /** One folder in front of another one, or to the end. */
  const order = (path, before) => change({ type: 'order', path, before });

  /** A move undone (list-hand.js). before, after: { groups, order }. Answers whether it was. */
  const putBack = async (before, after) => (await change({ type: 'back', before, after }))?.stale === false;

  async function rename(id, name) {
    const answer = await change({ type: 'rename', id, name });
    if (answer?.taken) showStatusNote({ key: 'folder-group', text: `There is already a group “${name}”`, error: true, ms: 8000 });
  }

  async function dissolve(id) {
    const group = byId(id);
    if (!group) return;
    await change({ type: 'dissolve', id });
    showStatusNote({ key: 'folder-group', text: `Took the group “${group.name}” apart`, ms: 10000, action: { label: 'Undo', run: () => change({ type: 'restore', group }), still: () => !byId(group.id) } });
  }

  /** One or several. The page shows it already (folder-groups-view.js), so nothing is drawn. */
  function fold(ids, folded) {
    const others = [ids].flat().map(byId).filter((group) => group && group.folded !== folded);
    if (!others.length) return;
    for (const group of others) group.folded = folded;
    window.api.changeFolderGroups({ type: 'fold', ids: others.map(({ id }) => id), folded }).catch((err) => console.error('[groups] not kept:', err));
  }

  function start() {
    const taken = (next) => {
      if (take(next) && typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce) refreshSidebar({ reason: 'sessions' });
    };
    window.api.onFolderGroups?.(taken);
    window.api.getFolderGroups?.().then(taken, (err) => console.error('[groups] not read:', err));
  }

  return { all: () => groups, byId, groupOf, nameOf, take, arrange, suggestName, dropMark, put, order, move: (id, next) => change({ type: 'move', id, next }), putBack, rename, dissolve, fold, start };
})();

if (typeof window !== 'undefined' && window.api) FolderGroups.start();
if (typeof module !== 'undefined' && module.exports) module.exports = FolderGroups;
