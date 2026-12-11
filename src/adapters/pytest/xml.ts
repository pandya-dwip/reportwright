/**
 * Minimal XML reader for JUnit reports. Elements, attributes, text, CDATA, comments, processing
 * instructions, and the predefined and numeric character references are supported. DTDs are
 * skipped and never expanded, so external entities and entity expansion attacks cannot apply;
 * any other named entity is an error.
 */

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: XmlElement[];
  /** Concatenated direct text and CDATA content. */
  text: string;
  /** 1-based line of the start tag. */
  readonly line: number;
  /** `false` when the document ended (or broke) before this element's end tag. */
  closed: boolean;
}

export interface XmlParseResult {
  /** Root element; partial when `error` is set. */
  readonly root?: XmlElement;
  readonly error?: { readonly message: string; readonly line: number };
}

const PREDEFINED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

class XmlError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

function decodeEntities(raw: string, offset: number): string {
  if (!raw.includes('&')) {
    return raw;
  }
  return raw.replace(/&([^;&\s]*);?/g, (match, name: string, at: number) => {
    if (!match.endsWith(';')) {
      throw new XmlError('Unterminated character reference.', offset + at);
    }
    if (name.startsWith('#')) {
      const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
        throw new XmlError(`Invalid character reference "${match}".`, offset + at);
      }
      return String.fromCodePoint(code);
    }
    const value = PREDEFINED[name];
    if (value === undefined) {
      throw new XmlError(`Unknown entity "${match}".`, offset + at);
    }
    return value;
  });
}

/** JUnit reports nest a few levels; the cap keeps hostile input from exhausting the stack. */
const MAX_DEPTH = 256;
const NAME = /[A-Za-z_:][\w.:-]*/y;
const ATTRIBUTE = /\s+([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;

export function parseXml(source: string): XmlParseResult {
  const text = source.startsWith('﻿') ? source.slice(1) : source;
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let position = 0;
  // Offsets only grow while parsing, so lines are counted incrementally.
  // The next newline is cached: re-searching from the last offset would rescan the rest of a
  // single-line document (pytest's usual output) on every element.
  let countedTo = 0;
  let countedLines = 1;
  let nextNewline = text.indexOf('\n');
  const lineAt = (offset: number): number => {
    if (offset < countedTo) {
      countedLines = 1;
      nextNewline = text.indexOf('\n');
    }
    while (nextNewline !== -1 && nextNewline < offset) {
      countedLines += 1;
      nextNewline = text.indexOf('\n', nextNewline + 1);
    }
    countedTo = offset;
    return countedLines;
  };
  const skipPast = (terminator: string, what: string): void => {
    const end = text.indexOf(terminator, position);
    if (end === -1) {
      throw new XmlError(`Unterminated ${what}.`, position);
    }
    position = end + terminator.length;
  };

  try {
    while (position < text.length) {
      const next = text.indexOf('<', position);
      const chunkEnd = next === -1 ? text.length : next;
      if (chunkEnd > position) {
        const chunk = text.slice(position, chunkEnd);
        const current = stack.at(-1);
        if (current !== undefined) {
          current.text += decodeEntities(chunk, position);
        } else if (chunk.trim() !== '') {
          throw new XmlError('Text outside the root element.', position);
        }
      }
      if (next === -1) {
        break;
      }
      position = next;
      if (text.startsWith('<!--', position)) {
        skipPast('-->', 'comment');
      } else if (text.startsWith('<![CDATA[', position)) {
        const start = position + 9;
        skipPast(']]>', 'CDATA section');
        const current = stack.at(-1);
        if (current === undefined) {
          throw new XmlError('CDATA outside the root element.', start);
        }
        current.text += text.slice(start, position - 3);
      } else if (text.startsWith('<?', position)) {
        skipPast('?>', 'processing instruction');
      } else if (text.startsWith('<!DOCTYPE', position)) {
        // Skipped, including an internal subset; declared entities are never expanded.
        const subset = text.indexOf('[', position);
        const close = text.indexOf('>', position);
        if (subset !== -1 && (close === -1 || subset < close)) {
          position = subset;
          skipPast(']', 'DOCTYPE');
        }
        skipPast('>', 'DOCTYPE');
      } else if (text.startsWith('</', position)) {
        NAME.lastIndex = position + 2;
        const name = NAME.exec(text)?.[0];
        const current = stack.pop();
        if (name === undefined || current?.name !== name) {
          throw new XmlError(
            `Unexpected end tag ${name !== undefined ? `"</${name}>"` : ''}${current !== undefined ? `; expected "</${current.name}>"` : ''}.`,
            position,
          );
        }
        position = NAME.lastIndex;
        skipPast('>', 'end tag');
        current.closed = true;
      } else {
        const start = position;
        NAME.lastIndex = position + 1;
        const name = NAME.exec(text)?.[0];
        if (name === undefined) {
          throw new XmlError('Invalid start tag.', position);
        }
        position = NAME.lastIndex;
        const attributes: Record<string, string> = {};
        for (;;) {
          ATTRIBUTE.lastIndex = position;
          const attribute = ATTRIBUTE.exec(text);
          if (attribute === null) {
            break;
          }
          const [, key = '', double, single] = attribute;
          attributes[key] = decodeEntities(double ?? single ?? '', position);
          position = ATTRIBUTE.lastIndex;
        }
        while (/\s/.test(text[position] ?? '')) {
          position += 1;
        }
        const selfClosing = text.startsWith('/>', position);
        if (!selfClosing && text[position] !== '>') {
          throw new XmlError(`Malformed start tag "<${name}".`, position);
        }
        position += selfClosing ? 2 : 1;
        const element: XmlElement = {
          name,
          attributes,
          children: [],
          text: '',
          line: lineAt(start),
          closed: selfClosing,
        };
        if (stack.length >= MAX_DEPTH) {
          throw new XmlError(
            `Elements are nested more than ${String(MAX_DEPTH)} levels deep.`,
            start,
          );
        }
        const parent = stack.at(-1);
        if (parent !== undefined) {
          parent.children.push(element);
        } else if (root === undefined) {
          root = element;
        } else {
          throw new XmlError('More than one root element.', start);
        }
        if (!selfClosing) {
          stack.push(element);
        }
      }
    }
    if (root === undefined) {
      return { error: { message: 'The document has no root element.', line: lineAt(position) } };
    }
    if (stack.length > 0) {
      return {
        root,
        error: {
          message: `The document ended before "</${stack.at(-1)?.name ?? ''}>".`,
          line: lineAt(text.length),
        },
      };
    }
    return { root };
  } catch (error) {
    if (!(error instanceof XmlError)) {
      throw error;
    }
    return {
      ...(root !== undefined ? { root } : {}),
      error: { message: error.message, line: lineAt(error.offset) },
    };
  }
}
