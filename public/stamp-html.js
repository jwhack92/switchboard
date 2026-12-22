// stamp-html.js: the same piece of fixed HTML, many times.
//
// stampHtml(el, html) is el.innerHTML = html, but the text is parsed once and
// copied from then on. For the icons of the 54 project headers, which every
// redraw of the list makes anew, that was a quarter of the redraw.
//
// Only for text out of the source: each different one is kept for good.

const stampedHtml = new Map(); // html → its nodes in a template

function stampHtml(el, html) {
  let made = stampedHtml.get(html);
  if (!made) {
    made = document.createElement('template');
    made.innerHTML = html;
    stampedHtml.set(html, made);
  }
  el.replaceChildren(made.content.cloneNode(true));
}
