const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createPreviewAssetUrl } = require('./preview-assets');
const { readTextFile, readTextEnd } = require('./text-file');
const { isOnlineOnly } = require('./cloud-file');
const networkLink = require('./network-link');

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAX_MEDIA_PREVIEW_BYTES = 32 * 1024 * 1024;
const IMAGE_MIME_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
};

// The .pptx preview is a viewer page served over switchboard-preview://, not
// something this module renders. This fork has not ported public/pptx-preview.*
// (html/css/js) or the esbuild `bundle:pptx` step that builds it, so the page
// is absent and realpath()ing it would throw ENOENT from readPreviewFile — a
// file the listing had already advertised as viewable. Rather than advertise a
// preview that cannot open, .pptx stays what BINARY_EXTENSIONS already calls
// it: not viewable. Port public/pptx-preview.html and this turns itself back
// on with no change here.
const PPTX_VIEWER_PATH = path.join(__dirname, 'public', 'pptx-preview.html');

function hasPptxViewer() {
  try {
    return fs.statSync(PPTX_VIEWER_PATH).isFile();
  } catch {
    return false;
  }
}

function previewType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_MIME_TYPES[ext]) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.pptx') return hasPptxViewer() ? 'pptx' : 'text';
  if (ext === '.html' || ext === '.htm') return 'html';
  return 'text';
}

/** The type of what is shown as a picture, or null. */
const pictureMimeType = (filePath) => IMAGE_MIME_TYPES[path.extname(filePath).toLowerCase()] || null;

function previewLimit(filePath) {
  return ['image', 'pdf', 'pptx'].includes(previewType(filePath)) ? MAX_MEDIA_PREVIEW_BYTES : MAX_PREVIEW_BYTES;
}
const BINARY_EXTENSIONS = new Set([
  '.7z', '.a', '.avi', '.bin', '.bmp', '.class', '.db', '.dmg', '.dll', '.doc',
  '.docx', '.dylib', '.eot', '.exe', '.gif', '.gz', '.ico', '.jar', '.jpeg',
  '.jpg', '.mov', '.mp3', '.mp4', '.o', '.otf', '.pdf', '.png', '.ppt', '.pptx',
  '.pyc', '.rar', '.so', '.sqlite', '.sqlite3', '.tar', '.tiff', '.ttf', '.wav',
  '.webm', '.webp', '.woff', '.woff2', '.xls', '.xlsx', '.xz', '.zip',
]);

function isWithinRoot(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  );
}

function resolveProjectEntry(projectPath, relativePath = '') {
  if (typeof projectPath !== 'string' || !path.isAbsolute(projectPath)) {
    throw new Error('Project path must be absolute');
  }
  if (typeof relativePath !== 'string' || path.isAbsolute(relativePath)) {
    throw new Error('Invalid project-relative path');
  }

  const root = fs.realpathSync(projectPath);
  const candidate = path.resolve(root, relativePath);
  if (!isWithinRoot(root, candidate)) {
    throw new Error('This leads to a place outside the project folder, so it is not opened here.');
  }
  // Before the disk is asked where it leads: that would ask the other computer.
  if (networkLink.leadsToNetwork(root, path.relative(root, candidate))) throw new Error('This leads to a place outside the project folder, so it is not opened here.');
  const resolved = fs.realpathSync(candidate);
  if (!isWithinRoot(root, resolved)) {
    throw new Error('This leads to a place outside the project folder, so it is not opened here.');
  }
  return { root, resolved };
}

/** forList: a file that is only online is not fetched to see what is in it. */
function isViewableFile(filePath, stat, { forList = false } = {}) {
  if (!stat.isFile() || stat.size > previewLimit(filePath)) return false;
  if (['image', 'pdf', 'pptx'].includes(previewType(filePath))) return true;
  return holdsText(filePath, stat, forList);
}

function holdsText(filePath, stat, forList = false) {
  if (BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return false;
  if (!stat.size || (forList && isOnlineOnly(stat))) return true;

  const sampleSize = Math.min(stat.size, 8192);
  const sample = Buffer.allocUnsafe(sampleSize);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, sample, 0, sampleSize, 0);
  } finally {
    fs.closeSync(fd);
  }
  return !sample.includes(0);
}

function listProjectDirectory(projectPath, relativePath = '') {
  const { root, resolved } = resolveProjectEntry(projectPath, relativePath);
  const directoryStat = fs.lstatSync(resolved);
  if (!directoryStat.isDirectory()) throw new Error('This is not a folder');

  return fs.readdirSync(resolved, { withFileTypes: true }).map(dirent => {
    const absolutePath = path.join(resolved, dirent.name);
    const stat = fs.lstatSync(absolutePath);
    const entryRelativePath = path.relative(root, absolutePath);
    const type = stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other';
    let viewable = false;
    if (type === 'file') {
      try { viewable = isViewableFile(absolutePath, stat, { forList: true }); } catch {}
    }
    return {
      name: dirent.name,
      relativePath: entryRelativePath,
      type,
      size: stat.size,
      viewable,
      previewType: viewable ? previewType(absolutePath) : null,
    };
  }).sort((a, b) => {
    if (a.type === 'directory' && b.type !== 'directory') return -1;
    if (a.type !== 'directory' && b.type === 'directory') return 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function readProjectFile(projectPath, relativePath, options) {
  const { root, resolved } = resolveProjectEntry(projectPath, relativePath);
  return readPreviewFile(resolved, root, options);
}

/** Text over the limit, a log most of all. Not HTML: half a page is none. */
function isLongText(filePath, stat) {
  return stat.size > MAX_PREVIEW_BYTES && previewType(filePath) === 'text' && holdsText(filePath, stat);
}

/**
 * What a viewer shows of a file. Of text over the limit only the end:
 * `tail` is then { size }, the size of the whole file.
 * `asText`: whatever is text comes as its source, of any size. An HTML page or
 * an SVG is then not a page or a picture. The rest is read as without it.
 */
function readPreviewFile(filePath, projectRoot, { asText = false } = {}) {
  const stat = fs.statSync(filePath);
  if (asText && stat.isFile() && holdsText(filePath, stat)) {
    return { filePath, previewType: 'text', fileUrl: pathToFileURL(filePath).href, ...readTextFile(filePath) };
  }
  if (stat.isFile() && isLongText(filePath, stat)) {
    return { filePath, previewType: 'text', fileUrl: pathToFileURL(filePath).href, tail: { size: stat.size },
      ...readTextEnd(filePath, stat.size, MAX_PREVIEW_BYTES) };
  }
  if (!isViewableFile(filePath, stat)) {
    const error = new Error(stat.size > previewLimit(filePath)
      ? 'This file is too large for a preview.'
      : 'This kind of file has no preview here.');
    if (stat.isFile()) error.code = 'PREVIEW_UNAVAILABLE';
    throw error;
  }
  const type = previewType(filePath);
  const result = { filePath, previewType: type, fileUrl: pathToFileURL(filePath).href };
  if (type === 'html') result.previewUrl = createPreviewAssetUrl(filePath, projectRoot);
  if (type === 'pptx') result.previewUrl = createPreviewAssetUrl(PPTX_VIEWER_PATH);
  if (type === 'image' || type === 'pdf' || type === 'pptx') {
    const mimeType = type === 'pdf' ? 'application/pdf'
      : type === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      : IMAGE_MIME_TYPES[path.extname(filePath).toLowerCase()];
    return { ...result, mimeType, base64: fs.readFileSync(filePath).toString('base64') };
  }
  return { ...result, ...readTextFile(filePath) };
}

// Only called for a user opening a file, never for background preview reads.

module.exports = {
  MAX_PREVIEW_BYTES,
  MAX_MEDIA_PREVIEW_BYTES,
  isViewableFile,
  listProjectDirectory,
  readProjectFile,
  readPreviewFile,
  resolveProjectEntry,
  pictureMimeType,
};
