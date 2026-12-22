// git-pictures.js: a changed picture as it was and as it is, side by side, each
// with its size. For the Changes view (git-changes-view.js) and the diff of the
// History view (git-graph-view.js).
//
// Main reads them (git-pictures.js in the root). They are only ever the source
// of an <img>: an SVG in there runs nothing and loads nothing.

/** As in project-files.js, which has the last word. */
const gitIsPicture = (path) => /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(path);

function gitPictureBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

function gitPictureSide(path, label, side) {
  const figure = document.createElement('figure');
  figure.className = 'git-picture';
  const caption = document.createElement('figcaption');
  const name = document.createElement('b');
  name.textContent = label;
  const size = document.createElement('span');
  caption.append(name, ' ', size);
  figure.append(caption);
  const say = (text) => {
    const note = document.createElement('div');
    note.className = 'git-picture-none';
    note.textContent = text;
    return note;
  };
  if (side.error) {
    figure.append(say(side.error));
    return figure;
  }
  const bytes = gitPictureBytes(side.bytes);
  size.textContent = bytes;
  const img = document.createElement('img');
  img.alt = `${label}: ${path}`;
  // An SVG without a size of its own reports 0.
  img.addEventListener('load', () => { if (img.naturalWidth) size.textContent = `${img.naturalWidth} × ${img.naturalHeight} px, ${bytes}`; });
  img.addEventListener('error', () => img.replaceWith(say('This picture cannot be shown. The file may be damaged.')));
  img.src = `data:${side.mimeType};base64,${side.base64}`;
  figure.append(img);
  return figure;
}

/** The element for main's answer, or null when there is nothing to show. */
function gitPicturesEl(path, answer) {
  if (!answer) return null;
  const { before, after, error } = answer;
  if (!before && !after && !error) return null;
  const el = document.createElement('div');
  el.className = 'git-pictures';
  if (error) el.append(gitPictureSide(path, 'Picture', { error }));
  else if (before && after) el.append(gitPictureSide(path, 'Before', before), gitPictureSide(path, 'After', after));
  else el.append(gitPictureSide(path, before ? 'Deleted' : 'New', before || after));
  return el;
}

/** Main's answer, or null for a file that is no picture. A failure is said where the picture would be. */
async function readGitPictures(path, ask) {
  if (!gitIsPicture(path)) return null;
  try {
    const answer = await ask();
    return answer?.ok ? answer : { error: `The picture could not be read: ${answer?.error || 'no answer'}` };
  } catch (err) {
    return { error: `The picture could not be read: ${err.message}` };
  }
}

/** How much of the memory for diffs they take. */
const gitPicturesLength = (answer) => (answer?.before?.base64?.length || 0) + (answer?.after?.base64?.length || 0);

if (typeof module !== 'undefined') module.exports = { gitIsPicture, gitPictureBytes, gitPicturesEl, readGitPictures, gitPicturesLength };
