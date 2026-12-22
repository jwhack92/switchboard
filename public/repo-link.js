// repo-link.js: "Open repository in the browser" in the menus of a folder
// and of a project, when its origin is on GitHub, GitLab or Bitbucket.
//
// Main asks git for the address (repo-web-url.js), which takes a moment. The
// menu waits for it, but not long: then it opens without the row, and has it the
// next time. A row that came later would move the others under the pointer.
//
// Depends on globals: showContextMenu, PICONS, pathBasename (projects-view.js),
// copyText, openWebPage (copy-text.js), FileMenu (file-menu.js)

const REPO_LINK_WAIT_MS = 250;
const REPO_LINK_FOLDERS = 20; // of one project

const repoLinks = new Map(); // folder → its address, or null; as git said it last
let repoMenuAsked = 0;

/** Asks for the folders. Resolves when all are known. */
function readRepoLinks(folders) {
  return Promise.all(folders.map((folder) => window.api.getRepoWebUrl(folder)
    .then((url) => { repoLinks.set(folder, url); }, () => { repoLinks.set(folder, null); })));
}

/** One row for each repository among the folders. With more than one, each says which. */
function repoLinkItems(folders) {
  const byUrl = new Map();
  for (const folder of folders) {
    const url = repoLinks.get(folder);
    if (url && !byUrl.has(url)) byUrl.set(url, folder);
  }
  return [...byUrl].map(([url, folder]) => ({
    label: 'Open repository in the browser',
    icon: PICONS.open(14),
    hint: byUrl.size > 1 ? pathBasename(folder) : '',
    onClick: () => openWebPage(url),
  }));
}

/** Opens the menu itemsOf(rows) gives, with the rows for these folders. */
async function showMenuWithRepo(folders, itemsOf, position) {
  const asked = ++repoMenuAsked;
  const all = [...new Set(folders.filter(Boolean))].slice(0, REPO_LINK_FOLDERS);
  // Also when they are known: the remote may be another one by the next time.
  const read = readRepoLinks(all);
  if (!all.every((folder) => repoLinks.has(folder))) {
    await Promise.race([read, new Promise((resolve) => setTimeout(resolve, REPO_LINK_WAIT_MS))]);
    if (asked !== repoMenuAsked || (position.anchor && !position.anchor.isConnected)) return;
  }
  showContextMenu(itemsOf(repoLinkItems(all)), position);
}

/** What leads to a folder outside the app. The menus of a folder and of a project have the same rows. */
const folderPlaceItems = (folder, repo) => [
  ...repo,
  { label: 'Open folder', icon: PICONS.folder(14), onClick: () => window.FileMenu.openFolder(folder) },
  { label: 'Copy path', onClick: () => copyText(folder) },
];

/** The menu of a folder in the Sessions tab: these items around what leads to the folder itself. */
function showFolderMenu(folder, { first, last = [] }, position) {
  return showMenuWithRepo([folder], (repo) => [
    ...first,
    ...folderPlaceItems(folder, repo),
    ...(last.length ? [{ sep: true }, ...last] : []),
  ], position);
}
