// The functions, classes, headings and so on of an open file, for "go to symbol"
// (symbol-picker.js). An ES module: codemirror-setup.js imports it into the bundle.
//
// They come from the syntax tree that colors the text. For the languages in KINDS the
// tree has a node for each of them. The others only color words (Ruby, Lua, INI): there
// it is what their coloring calls a definition or a heading. For the three in LINES that
// is of no use, and a line says it.
import { ensureSyntaxTree, language, syntaxTree } from '@codemirror/language';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';

const MOST = 5000;
const NAME_CHARS = 200;
/** Parsing the rest of a long file holds up the window for this long at most. */
const PARSE_MS = 400;

const NAMES = ['VariableDefinition', 'TypeDefinition', 'PropertyDefinition', 'PrivatePropertyDefinition', 'PropertyName', 'Definition', 'DefName', 'FieldName', 'BoundIdentifier',
  'FieldIdentifier', 'ScopedIdentifier', 'QualifiedIdentifier', 'DestructorName', 'OperatorName', 'TypeIdentifier', 'NamespaceIdentifier', 'ScopedTypeIdentifier', 'VariableName', 'Identifier', 'Name'];

const firstLine = (text) => text.split('\n', 1)[0];

/** The child that is the name of it. */
function nameOf(node) {
  for (let child = node.firstChild; child; child = child.nextSibling) if (NAMES.includes(child.name)) return child;
  return null;
}
const named = (kind) => ({ kind, at: nameOf });

// C and C++ keep the name inside the declarators: *f(int), (*f)(int).
function declared(node) {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (/Declarator$/.test(child.name)) return nameOf(child) || declared(child);
  }
  return null;
}

/** const name = () => ... and name: function () ... : a function that has its name from where it is put. */
function assigned(node) {
  let name = null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (NAMES.includes(child.name)) name = child;
    else if (['ArrowFunction', 'FunctionExpression', 'ClassExpression', 'ParamList'].includes(child.name) && name) return name;
  }
  return null;
}

const isTop = (node) => ['Script', 'SingleExpression', 'ExportDeclaration'].includes(node.parent?.name);
const heading = { kind: 'heading', text: (text) => firstLine(text).replace(/^\s*#+\s*|\s+#+\s*$/g, '').trim() };
const wholeLine = (kind) => ({ kind, text: (text) => firstLine(text).replace(/\s*\{.*$/, '').trim() });

/** How deep a key of JSON or YAML is: the outer two levels are a list to choose from, all of them are not. */
function keyDepth(node) {
  let depth = 0;
  for (let up = node.parent; up; up = up.parent) if (up.name === 'Property' || up.name === 'Pair') depth += 1;
  return depth;
}

// Node name -> { kind, at(node): the node of its name, text(text of the node) } .
const KINDS = {
  // JavaScript, TypeScript
  FunctionDeclaration: named('function'), ClassDeclaration: named('class'), MethodDeclaration: named('method'),
  InterfaceDeclaration: named('interface'), TypeAliasDeclaration: named('type'), EnumDeclaration: named('enum'), NamespaceDeclaration: named('namespace'),
  VariableDeclaration: { kind: 'function', at: assigned, also: (node) => (isTop(node) ? { kind: 'constant', at: nameOf } : null) },
  PropertyDeclaration: { kind: 'method', at: assigned },
  Property: { kind: 'method', at: (node) => (node.getChild('PropertyName') && keyDepth(node) < 2 && isJson(node) ? node.getChild('PropertyName') : assigned(node)), kindOf: (node) => (isJson(node) ? 'key' : 'method') },
  // Python, PHP
  FunctionDefinition: { kind: 'function', at: (node) => declared(node) || nameOf(node) }, ClassDefinition: named('class'),
  TraitDeclaration: named('trait'), NamespaceDefinition: named('namespace'),
  // Rust
  FunctionItem: named('function'), StructItem: named('struct'), EnumItem: named('enum'), TraitItem: named('trait'), ModItem: named('module'), TypeItem: named('type'),
  UnionItem: named('union'), ConstItem: named('constant'), StaticItem: named('constant'), MacroDefinition: named('macro'), ImplItem: { kind: 'impl', text: (text) => firstLine(text).replace(/^impl\s*|\s*\{.*$/g, '') },
  // Go
  FunctionDecl: named('function'), MethodDecl: named('method'), TypeSpec: named('type'),
  // Java, C++
  ConstructorDeclaration: named('method'), AnnotationTypeDeclaration: named('interface'), RecordDeclaration: named('class'),
  ClassSpecifier: named('class'), StructSpecifier: named('struct'), UnionSpecifier: named('union'), EnumSpecifier: named('enum'),
  // Markdown
  ATXHeading1: heading, ATXHeading2: heading, ATXHeading3: heading, ATXHeading4: heading, ATXHeading5: heading, ATXHeading6: heading,
  SetextHeading1: heading, SetextHeading2: heading,
  // CSS
  RuleSet: { kind: 'rule', text: (text) => text.slice(0, 1000).split('{', 1)[0].replace(/\s+/g, ' ').trim() }, MediaStatement: wholeLine('rule'), KeyframesStatement: wholeLine('rule'),
  // YAML
  Pair: { kind: 'key', at: (node) => (keyDepth(node) < 2 ? node.getChild('Key') : null) },
  // SQL
  Statement: { kind: 'statement', text: (text) => (/^create\s/i.test(text) ? firstLine(text).replace(/\s*\($/, '').replace(/;$/, '').trim() : '') },
};
// HTML and XML: what has an id, and headings.
const ELEMENT = /^<\s*([\w:.-]+)([^>]*)>/;
KINDS.Element = {
  kind: 'element',
  text(text) {
    const [, tag, rest] = ELEMENT.exec(text.slice(0, 2000)) || [];
    if (!tag) return '';
    const id = /\s(?:id|name|key)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);
    if (/^h[1-6]$/i.test(tag)) return `${tag} ${text.slice(0, 2000).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()}`;
    return id ? `${tag} #${id[1] ?? id[2]}` : '';
  },
};
// The code in a Markdown file is not what the file is made of.
const NOT_INTO = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock', 'ParamList', 'ArgList']);
const LEVEL = /^(?:ATX|Setext)Heading(\d)$/;

function isJson(node) {
  let top = node;
  while (top.parent) top = top.parent;
  return top.name === 'JsonText';
}

const LINES = {
  shell: { kind: 'function', line: /^[ \t]*(?:function[ \t]+([\w:.-]+)|([\w:.-]+)[ \t]*\([ \t]*\))/ },
  powershell: { kind: 'function', line: /^[ \t]*(?:function|filter|class)[ \t]+([\w:-]+)/i },
  toml: { kind: 'table', line: /^[ \t]*\[{1,2}([^\]#]+)\]/ },
};

const definitions = tagHighlighter([
  { tag: tags.heading, class: 'heading' },
  { tag: [tags.definition(tags.variableName), tags.definition(tags.name), tags.definition(tags.typeName), tags.definition(tags.propertyName), tags.function(tags.definition(tags.variableName))], class: 'definition' },
]);

/**
 * { symbols: [{ name, kind, from, depth }], line }, in the order of the file. line: only what is
 * above that line was read in time, or is in the list; undefined for all of it.
 */
export function symbolsOf(state) {
  const { doc } = state;
  const whole = ensureSyntaxTree(state, doc.length, PARSE_MS);
  const tree = whole || syntaxTree(state);
  const symbols = [];
  let full = false;
  const add = (name, kind, from, depth) => {
    const shown = name.replace(/\s+/g, ' ').trim().slice(0, NAME_CHARS);
    if (!shown) return;
    if (symbols.length < MOST) symbols.push({ name: shown, kind, from, depth }); else full = true;
  };

  const lineAt = (place) => ({ line: doc.lineAt(Math.min(place, doc.length)).number });
  const upTo = () => (full ? lineAt(symbols.at(-1).from) : whole ? {} : lineAt(tree.length));

  const byLine = LINES[state.facet(language)?.name];
  if (byLine) {
    let from = 0;
    for (const line of doc.iterLines()) {
      const found = byLine.line.exec(line);
      if (found) add(found[1] ?? found[2], byLine.kind, from + found[0].lastIndexOf(found[1] ?? found[2]), 0);
      from += line.length + 1;
    }
    return { symbols, ...upTo() };
  }

  // By a parser that only colors words the tree is flat.
  const flat = state.facet(language) && tree.topNode.type.name === 'Document' && !tree.topNode.getChild('Paragraph') && !hasKinds(tree);
  if (flat) {
    let before = null;
    highlightTree(tree, definitions, (from, to, kind) => {
      if (before?.to === from && before.kind === kind) before.to = to;
      else {
        if (before) add(doc.sliceString(before.from, before.to), before.kind, before.from, 0);
        before = { from, to, kind };
      }
    });
    if (before) add(doc.sliceString(before.from, before.to), before.kind, before.from, 0);
    // In an INI file every setting is a definition; its parts are what one looks for.
    if (symbols.some(({ kind }) => kind === 'heading')) symbols.splice(0, symbols.length, ...symbols.filter(({ kind }) => kind === 'heading'));
  } else {
    const open = []; // the ends of the ones around
    tree.iterate({
      enter(ref) {
        if (NOT_INTO.has(ref.name)) return false;
        const how = Object.hasOwn(KINDS, ref.name) ? KINDS[ref.name] : null;
        if (!how) return undefined;
        const { node } = ref;
        while (open.length && open.at(-1) <= ref.from) open.pop();
        let kind = how.kindOf ? how.kindOf(node) : how.kind;
        let from = ref.from;
        let name = '';
        if (how.text) name = how.text(doc.sliceString(ref.from, Math.min(ref.to, ref.from + 4000)));
        else {
          let at = how.at(node);
          if (!at && how.also) {
            const other = how.also(node);
            at = other?.at(node);
            kind = other?.kind;
          }
          if (at) {
            name = doc.sliceString(at.from, Math.min(at.to, at.from + NAME_CHARS));
            from = at.from;
          }
        }
        if (!name) return undefined;
        if (kind === 'key') name = name.replace(/^(["'])(.*)\1$/s, '$2');
        const level = LEVEL.exec(ref.name);
        add(name, kind, from, level ? level[1] - 1 : open.length);
        if (!level) open.push(ref.to);
        return undefined;
      },
    });
  }
  return { symbols, ...upTo() };
}

function hasKinds(tree) {
  for (let child = tree.topNode.firstChild; child; child = child.nextSibling) if (Object.hasOwn(KINDS, child.name)) return true;
  return false;
}
