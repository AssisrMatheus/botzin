// spec: docs/specs/ui/testing.md#server-rendering
// Markup in a form two renders can be compared in: what decides layout and paint (elements, their order, classes,
// inline styles, attributes, text) kept, what does not dropped or made canonical (comments and hydration markers,
// attribute and class order, style spacing, whitespace-only text, and the values of generated ids, which the server and
// the client count separately; references between ids keep their shape). Needs a DOM: call it from DOM tests.
// One ARIA attribute is dropped where a native one carries the same state: `aria-disabled` beside `disabled`. ui-sdk
// writes both on the server, where it cannot tell the element is a native button (`@ui-sdk/core`
// `buttonElementAttrs`, element `unknown`), and drops the ARIA copy once it binds the element; no style reads it.

/** Attributes whose value is a generated id or a list of them. */
const ID_ATTRIBUTES = new Set([
  'aria-activedescendant',
  'aria-controls',
  'aria-describedby',
  'aria-details',
  'aria-errormessage',
  'aria-flowto',
  'aria-labelledby',
  'aria-owns',
  'for',
  'id'
]);

/** Solid's hydration keys: ui-sdk's prebuilt server output writes them, a client mount never does. */
const HYDRATION_ATTRIBUTES = new Set(['_hk', 'data-hk']);

/**
 * A style attribute's declarations, split on the semicolons outside quotes and parentheses (`url("a;b")` stays whole).
 * @param style the attribute's text
 * @returns the trimmed, non-empty declarations
 */
const declarationsOf = (style: string): readonly string[] => {
  const declarations: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < style.length; index += 1) {
    const char = style.charAt(index);
    if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (char === ';' && depth === 0) {
      declarations.push(style.slice(start, index));
      start = index + 1;
    }
  }
  declarations.push(style.slice(start));
  return declarations
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration !== '');
};

/**
 * A style attribute as the test DOM parses it, as sorted `property:value` declarations: both renders go through the
 * same parser, so `height:0` and `height: 0px` (the serialisation browsers give) compare equal. A declaration the DOM
 * does not parse is kept as written, so a value the test DOM cannot read is still compared, never dropped.
 * @param style the attribute's text
 * @returns the canonical text
 */
const canonicalStyle = (style: string): string => {
  const probe = document.createElement('div');
  const canonical: string[] = [];
  for (const declaration of declarationsOf(style)) {
    probe.setAttribute('style', declaration);
    if (probe.style.length === 0) {
      canonical.push(`(unparsed) ${declaration.replace(/\s*:\s*/u, ':')}`);
      continue;
    }
    for (let index = 0; index < probe.style.length; index += 1) {
      const property = probe.style.item(index);
      canonical.push(`${property}:${probe.style.getPropertyValue(property)}`);
    }
  }
  return canonical.sort().join(';');
};

/**
 * The canonical text of markup: one line per element and text node, indented by depth.
 * @param html the markup
 * @returns the canonical text
 */
export const normalizeMarkup = (html: string): string => {
  const template = document.createElement('template');
  template.innerHTML = html;
  const ids = new Map<string, string>();
  /**
   * The placeholder of a generated id, numbered by first appearance.
   * @param id the id
   * @returns `#1`, `#2`, …
   */
  const idOf = (id: string): string => {
    let placeholder = ids.get(id);
    if (placeholder === undefined) {
      placeholder = `#${String(ids.size + 1)}`;
      ids.set(id, placeholder);
    }
    return placeholder;
  };
  const lines: string[] = [];
  /**
   * Writes one node and its children.
   * @param node the node
   * @param depth its depth
   */
  const walk = (node: Node, depth: number): void => {
    const indent = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/gu, ' ').trim();
      if (text !== '') lines.push(`${indent}"${text}"`);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const attributes = [...element.attributes]
      .filter(({ name }) => !HYDRATION_ATTRIBUTES.has(name))
      .filter(
        ({ name }) =>
          !(name === 'aria-disabled' && element.hasAttribute('disabled'))
      )
      .map(({ name, value }) => {
        if (name === 'class')
          return `class="${value.split(/\s+/u).filter(Boolean).sort().join(' ')}"`;
        if (name === 'style') return `style="${canonicalStyle(value)}"`;
        if (ID_ATTRIBUTES.has(name)) {
          return `${name}="${value.split(/\s+/u).filter(Boolean).map(idOf).join(' ')}"`;
        }
        return `${name}="${value}"`;
      })
      .sort();
    lines.push(
      `${indent}<${element.tagName.toLowerCase()}${attributes.map((a) => ` ${a}`).join('')}>`
    );
    const children =
      element instanceof HTMLTemplateElement
        ? element.content.childNodes
        : element.childNodes;
    for (const child of children) walk(child, depth + 1);
  };
  for (const child of template.content.childNodes) walk(child, 0);
  return lines.join('\n');
};

/**
 * The first line where two canonical markups differ, with a little context, for a failure message.
 * @param expected the server's canonical markup
 * @param actual the client's canonical markup
 * @returns a short report, or undefined when they are equal
 */
export const markupDifference = (
  expected: string,
  actual: string
): string | undefined => {
  if (expected === actual) return undefined;
  const a = expected.split('\n');
  const b = actual.split('\n');
  let line = 0;
  while (line < a.length && a[line] === b[line]) line += 1;
  return [
    `first difference at line ${String(line + 1)}:`,
    `  server: ${a[line] ?? '(end)'}`,
    `  client: ${b[line] ?? '(end)'}`
  ].join('\n');
};
