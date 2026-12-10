/**
 * Minimal DOM builder. All text is inserted as text nodes (never parsed as HTML), inline event
 * handler attributes and `style` attributes are refused, and URL attributes accept only
 * report-relative paths or in-page anchors.
 */

export type Child = Node | string | number | false | null | undefined | readonly Child[];

type AttributeValue = string | number | boolean | null | undefined;
type EventHandler = (event: Event) => void;

export type Props = Readonly<Record<string, AttributeValue | EventHandler>>;

const URL_ATTRIBUTES = new Set(['href', 'src', 'poster', 'action', 'formaction', 'xlink:href']);

/** Accepts `#…` anchors and relative paths; rejects any scheme, protocol-relative URL, or backslash. */
export function isSafeUrl(value: string): boolean {
  if (value.startsWith('#')) {
    return true;
  }
  return (
    value.length > 0 &&
    !/^[a-z][a-z0-9+.-]*:/i.test(value) &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
    !/[\u0000-\u001f]/.test(value)
  );
}

function applyProps(element: Element, props: Props | null | undefined): void {
  if (props === null || props === undefined) {
    return;
  }
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (typeof value === 'function') {
      element.addEventListener(key.slice(2).toLowerCase(), value);
      continue;
    }
    const name = key === 'className' ? 'class' : key;
    if (name.toLowerCase().startsWith('on') || name.toLowerCase() === 'style') {
      continue;
    }
    if (URL_ATTRIBUTES.has(name) && !isSafeUrl(String(value))) {
      continue;
    }
    element.setAttribute(name, value === true ? '' : String(value));
  }
}

export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      append(parent, child);
    }
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  applyProps(element, props);
  append(element, children);
  return element;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(
  tag: keyof SVGElementTagNameMap,
  attributes: Readonly<Record<string, string | number>> = {},
  ...children: Child[]
): SVGElement {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  append(element, children);
  return element;
}

/** Sets a CSS property through the CSSOM (allowed by the report's Content Security Policy). */
export function setStyle(element: HTMLElement, property: string, value: string): void {
  element.style.setProperty(property, value);
}
